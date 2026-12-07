//go:build e2e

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

package e2e_test

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/require"
)

const (
	gatewayBackendToken     = "e2e-gateway-token" // #nosec G101
	gatewayMultiplexerProto = "headlamp.multiplexer.k8s.io"
	privateTokenProtoPrefix = "base64url.headlamp.backend.authorization.k8s.io." // #nosec G101
)

type gatewayProcess struct {
	command       *exec.Cmd
	exited        chan struct{}
	exitErr       error
	output        *os.File
	publicPort    int
	protectedPort int
	tls           bool
	token         string
	stopped       bool
}

func startGatewayProcess(t *testing.T, tlsEnabled bool) *gatewayProcess {
	return startGatewayProcessWithToken(t, tlsEnabled, gatewayBackendToken)
}

//nolint:funlen // Starts the real binary and keeps readiness/error cleanup in one bounded helper.
func startGatewayProcessWithToken(t *testing.T, tlsEnabled bool, token string) *gatewayProcess {
	t.Helper()

	binary, err := filepath.Abs(os.Getenv("HEADLAMP_E2E_BINARY"))
	require.NoError(t, err)
	require.NotEmpty(t, os.Getenv("HEADLAMP_E2E_BINARY"), "set HEADLAMP_E2E_BINARY to a built Headlamp backend")

	directory := t.TempDir()
	staticDirectory := filepath.Join(directory, "static")
	require.NoError(t, os.Mkdir(staticDirectory, 0o700))
	require.NoError(t, os.WriteFile(filepath.Join(staticDirectory, "index.html"),
		[]byte("<!doctype html><title>Gateway E2E</title>"), 0o600))

	output, err := os.CreateTemp(directory, "gateway-*.log")
	require.NoError(t, err)

	publicPort, protectedPort := ephemeralPortPair(t)

	args := []string{
		"-in-cluster",
		"-enable-dynamic-clusters",
		"-listen-addr=127.0.0.1",
		"-port=" + strconv.Itoa(publicPort),
		"-backend-token-proxy",
		"-backend-token-proxy-port=" + strconv.Itoa(protectedPort),
		"-html-static-dir=" + staticDirectory,
		"-log-level=warn",
	}

	if tlsEnabled {
		certPath, pathErr := filepath.Abs(filepath.Join("..", "cmd", "headlamp_testdata", "headlamp.crt"))
		require.NoError(t, pathErr)
		keyPath, pathErr := filepath.Abs(filepath.Join("..", "cmd", "headlamp_testdata", "headlamp.key"))
		require.NoError(t, pathErr)

		args = append(args,
			"-tls-cert-path="+certPath,
			"-tls-key-path="+keyPath)
	}

	//nolint:gosec // The E2E caller explicitly selects this test binary.
	command := exec.CommandContext(t.Context(), binary, args...)

	command.Env = append(os.Environ(),
		"HEADLAMP_BACKEND_TOKEN="+token,
		"HOME="+directory,
		"XDG_CONFIG_HOME="+directory,
		"TMPDIR="+directory,
		"KUBERNETES_SERVICE_HOST=",
		"KUBERNETES_SERVICE_PORT=")
	command.Stderr = output

	stdout, err := command.StdoutPipe()
	require.NoError(t, err)
	require.NoError(t, command.Start())

	process := &gatewayProcess{
		command:       command,
		exited:        make(chan struct{}),
		output:        output,
		publicPort:    publicPort,
		protectedPort: protectedPort,
		tls:           tlsEnabled,
		token:         token,
	}
	ready := make(chan struct{})
	scanned := make(chan struct{})

	go func() {
		process.exitErr = command.Wait()
		close(process.exited)
	}()
	go func() {
		defer close(scanned)

		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			_, _ = fmt.Fprintln(output, scanner.Text())
			if scanner.Text() == "HEADLAMP_BACKEND_READY" {
				close(ready)
			}
		}
	}()

	t.Cleanup(func() {
		process.cleanup(t)
		require.NoError(t, output.Close())
	})

	select {
	case <-ready:
	case <-process.exited:
		<-scanned

		log, _ := os.ReadFile(output.Name())
		t.Fatalf("Headlamp exited before readiness: %v\n%s", process.exitErr, log)
	case <-time.After(20 * time.Second):
		t.Fatal("Headlamp did not report gateway readiness")
	}

	return process
}

func (p *gatewayProcess) baseURL(protected bool) string {
	hostPort := strconv.Itoa(p.publicPort)
	scheme := "http"

	if protected {
		hostPort = strconv.Itoa(p.protectedPort)
	} else if p.tls {
		scheme = "https"
	}

	return scheme + "://127.0.0.1:" + hostPort
}

func (p *gatewayProcess) client() *http.Client {
	if !p.tls {
		return http.DefaultClient
	}

	return &http.Client{
		Transport: &http.Transport{
			//nolint:gosec // This E2E server intentionally uses a private test certificate.
			TLSClientConfig: &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS12},
		},
	}
}

func (p *gatewayProcess) stop(t *testing.T) {
	t.Helper()

	if p.stopped {
		return
	}

	select {
	case <-p.exited:
		p.stopped = true
		require.NoError(t, p.exitErr)
		t.Fatal("gateway process exited before the test requested shutdown")
	default:
	}

	_ = p.command.Process.Signal(os.Interrupt)

	select {
	case <-p.exited:
	case <-time.After(5 * time.Second):
		require.NoError(t, p.command.Process.Kill())
		<-p.exited
	}

	p.stopped = true
	if runtime.GOOS != "windows" {
		require.NoError(t, p.exitErr)
	}
}

func (p *gatewayProcess) cleanup(t *testing.T) {
	t.Helper()

	if p.stopped {
		return
	}

	select {
	case <-p.exited:
		p.stopped = true
		require.NoError(t, p.exitErr)

		return
	default:
		p.stop(t)
	}
}

//nolint:funlen // Exercises real HTTP, network, and WebSocket gateway boundaries in one process.
func TestBackendTokenGatewayProcess(t *testing.T) {
	process := startGatewayProcess(t, false)

	t.Run("public listener is the only unauthenticated entrypoint", func(t *testing.T) {
		for _, directToken := range []string{"", "wrong-token"} {
			request, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
				process.baseURL(true)+"/config", nil)
			require.NoError(t, err)

			request.Host = "127.0.0.1:" + strconv.Itoa(process.publicPort)

			if directToken != "" {
				request.Header.Set("X-HEADLAMP_BACKEND-TOKEN", directToken)
			}

			response, err := process.client().Do(request)
			require.NoError(t, err)

			_, _ = io.Copy(io.Discard, response.Body)
			require.NoError(t, response.Body.Close())
			require.Equal(t, http.StatusForbidden, response.StatusCode)
		}

		request, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
			process.baseURL(true)+"/config", nil)
		require.NoError(t, err)

		request.Host = "127.0.0.1:" + strconv.Itoa(process.publicPort)
		request.Header.Set("X-HEADLAMP_BACKEND-TOKEN", process.token)

		response, err := process.client().Do(request)
		require.NoError(t, err)
		t.Cleanup(func() { _ = response.Body.Close() })
		require.Equal(t, http.StatusOK, response.StatusCode)

		for _, address := range nonLoopbackAddresses(t) {
			dialer := net.Dialer{Timeout: 500 * time.Millisecond}

			connection, err := dialer.DialContext(
				t.Context(),
				"tcp",
				net.JoinHostPort(address, strconv.Itoa(process.protectedPort)),
			)
			if err == nil {
				_ = connection.Close()

				t.Fatalf("protected listener unexpectedly reachable on %s", address)
			}
		}
	})

	t.Run("gateway overwrites client credentials for HTTP", func(t *testing.T) {
		for _, clientTokens := range [][]string{{}, {"wrong-token"}, {"one", "two"}} {
			request, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
				process.baseURL(false)+"/config", nil)
			require.NoError(t, err)

			for _, token := range clientTokens {
				request.Header.Add("X-HEADLAMP_BACKEND-TOKEN", token)
			}

			response, err := process.client().Do(request)
			require.NoError(t, err)

			body, err := io.ReadAll(response.Body)
			require.NoError(t, err)
			require.NoError(t, response.Body.Close())
			require.Equal(t, http.StatusOK, response.StatusCode)
			require.NotContains(t, string(body), process.token)
		}
	})

	t.Run("gateway preserves public assets", func(t *testing.T) {
		request, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
			process.baseURL(false)+"/", nil)
		require.NoError(t, err)

		response, err := process.client().Do(request)
		require.NoError(t, err)
		body, err := io.ReadAll(response.Body)
		require.NoError(t, err)
		require.NoError(t, response.Body.Close())
		require.Equal(t, http.StatusOK, response.StatusCode)
		require.Contains(t, string(body), "Gateway E2E")
	})

	t.Run("gateway token cannot authorize cluster mutations", func(t *testing.T) {
		request, err := http.NewRequestWithContext(t.Context(), http.MethodPost,
			process.baseURL(false)+"/cluster",
			strings.NewReader(`{"name":"attacker","server":"https://attacker.invalid"}`))
		require.NoError(t, err)
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-HEADLAMP_BACKEND-TOKEN", process.token)

		response, err := process.client().Do(request)
		require.NoError(t, err)

		_, _ = io.Copy(io.Discard, response.Body)
		require.NoError(t, response.Body.Close())
		require.Equal(t, http.StatusUnauthorized, response.StatusCode)
	})

	t.Run("gateway overwrites private WebSocket protocol", func(t *testing.T) {
		protectedHeaders := http.Header{}
		protectedHeaders.Set("Origin", process.baseURL(false))

		protectedDialer := *websocket.DefaultDialer
		protectedDialer.NetDialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(
				ctx,
				network,
				net.JoinHostPort("127.0.0.1", strconv.Itoa(process.protectedPort)),
			)
		}
		_, protectedResponse, err := protectedDialer.Dial(
			"ws://127.0.0.1:"+strconv.Itoa(process.publicPort)+"/wsMultiplexer",
			protectedHeaders)
		require.Error(t, err)
		require.NotNil(t, protectedResponse)
		require.Equal(t, http.StatusForbidden, protectedResponse.StatusCode)
		require.NoError(t, protectedResponse.Body.Close())

		attackerProtocol := privateTokenProtoPrefix +
			base64.RawURLEncoding.EncodeToString([]byte("attacker-token"))
		dialer := websocket.Dialer{Subprotocols: []string{
			gatewayMultiplexerProto, attackerProtocol,
		}}
		headers := http.Header{}
		headers.Set("Origin", process.baseURL(false))

		connection, response, err := dialer.Dial(
			"ws"+strings.TrimPrefix(process.baseURL(false), "http")+"/wsMultiplexer", headers)
		require.NoError(t, err)
		require.Equal(t, http.StatusSwitchingProtocols, response.StatusCode)
		require.NoError(t, response.Body.Close())
		require.Equal(t, gatewayMultiplexerProto, connection.Subprotocol())
		require.NoError(t, connection.Close())
	})

	process.stop(t)
}

func TestBackendTokenGatewayTLSProcess(t *testing.T) {
	process := startGatewayProcess(t, true)

	configRequest, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
		process.baseURL(false)+"/config", nil)
	require.NoError(t, err)

	configResponse, err := process.client().Do(configRequest)
	require.NoError(t, err)

	_, _ = io.Copy(io.Discard, configResponse.Body)
	require.NoError(t, configResponse.Body.Close())
	require.Equal(t, http.StatusOK, configResponse.StatusCode)

	dialer := websocket.Dialer{
		Subprotocols: []string{gatewayMultiplexerProto},
		//nolint:gosec // This E2E server intentionally uses a private test certificate.
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS12},
	}
	connection, response, err := dialer.Dial(
		"wss://127.0.0.1:"+strconv.Itoa(process.publicPort)+"/wsMultiplexer",
		http.Header{"Origin": []string{process.baseURL(false)}})
	require.NoError(t, err)
	require.Equal(t, http.StatusSwitchingProtocols, response.StatusCode)
	require.NoError(t, response.Body.Close())
	require.Equal(t, gatewayMultiplexerProto, connection.Subprotocol())

	require.NoError(t, connection.Close())
	process.stop(t)
}

func TestBackendTokenGatewayGeneratesTokenWithoutConfiguration(t *testing.T) {
	process := startGatewayProcessWithToken(t, false, "")

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
		process.baseURL(false)+"/config", nil)
	require.NoError(t, err)

	response, err := process.client().Do(request)
	require.NoError(t, err)

	_, _ = io.Copy(io.Discard, response.Body)
	require.NoError(t, response.Body.Close())
	require.Equal(t, http.StatusOK, response.StatusCode)

	for _, token := range []string{"", "incorrect-token"} {
		directRequest, requestErr := http.NewRequestWithContext(t.Context(), http.MethodGet,
			process.baseURL(true)+"/config", nil)
		require.NoError(t, requestErr)
		directRequest.Host = "127.0.0.1:" + strconv.Itoa(process.publicPort)
		directRequest.Header.Set("X-HEADLAMP_BACKEND-TOKEN", token)

		directResponse, requestErr := process.client().Do(directRequest)
		require.NoError(t, requestErr)
		_, _ = io.Copy(io.Discard, directResponse.Body)
		require.NoError(t, directResponse.Body.Close())
		require.Equal(t, http.StatusForbidden, directResponse.StatusCode)
	}

	process.stop(t)
}

func TestBackendTokenGatewayRejectsTokenFromPreviousProcess(t *testing.T) {
	oldProcess := startGatewayProcessWithToken(t, false, "old-e2e-gateway-token-0123456789")
	oldProcess.stop(t)

	newProcess := startGatewayProcessWithToken(t, false, "new-e2e-gateway-token-0123456789")

	oldRequest, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
		newProcess.baseURL(true)+"/config", nil)
	require.NoError(t, err)

	oldRequest.Host = "127.0.0.1:" + strconv.Itoa(newProcess.publicPort)
	oldRequest.Header.Set("X-HEADLAMP_BACKEND-TOKEN", oldProcess.token)

	oldResponse, err := newProcess.client().Do(oldRequest)
	require.NoError(t, err)

	_, _ = io.Copy(io.Discard, oldResponse.Body)
	require.NoError(t, oldResponse.Body.Close())
	require.Equal(t, http.StatusForbidden, oldResponse.StatusCode)

	newRequest, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
		newProcess.baseURL(true)+"/config", nil)
	require.NoError(t, err)

	newRequest.Host = "127.0.0.1:" + strconv.Itoa(newProcess.publicPort)
	newRequest.Header.Set("X-HEADLAMP_BACKEND-TOKEN", newProcess.token)

	newResponse, err := newProcess.client().Do(newRequest)
	require.NoError(t, err)

	_, _ = io.Copy(io.Discard, newResponse.Body)
	require.NoError(t, newResponse.Body.Close())
	require.Equal(t, http.StatusOK, newResponse.StatusCode)

	newProcess.stop(t)
}

func nonLoopbackAddresses(t *testing.T) []string {
	t.Helper()

	interfaces, err := net.InterfaceAddrs()
	require.NoError(t, err)

	addresses := []string{}

	for _, address := range interfaces {
		ip, _, err := net.ParseCIDR(address.String())
		if err != nil || ip.IsLoopback() || ip.IsUnspecified() {
			continue
		}

		addresses = append(addresses, ip.String())
	}

	return addresses
}

func ephemeralPortPair(t *testing.T) (int, int) {
	t.Helper()

	publicListener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	require.NoError(t, err)

	protectedListener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	require.NoError(t, err)

	publicPort := publicListener.Addr().(*net.TCPAddr).Port
	protectedPort := protectedListener.Addr().(*net.TCPAddr).Port

	require.NoError(t, protectedListener.Close())
	require.NoError(t, publicListener.Close())
	require.NotEqual(t, publicPort, protectedPort)

	return publicPort, protectedPort
}
