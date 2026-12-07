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

package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/auth"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/cache"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/headlampconfig"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/kubeconfig"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/telemetry"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	authenticationv1 "k8s.io/api/authentication/v1"
	authenticationv1beta1 "k8s.io/api/authentication/v1beta1"
	authorizationv1 "k8s.io/api/authorization/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
	"k8s.io/client-go/tools/clientcmd"
	"k8s.io/client-go/tools/clientcmd/api"
)

//nolint:funlen // Exercises gateway, invalid-user, and valid-user route credentials.
func TestClusterManagementRequiresAuthenticatedUserInCluster(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "in-cluster-gateway-token")

	store := kubeconfig.NewContextStore()
	require.NoError(t, store.AddContext(&kubeconfig.Context{
		Name: "main", Source: kubeconfig.InCluster, Cluster: &api.Cluster{Server: "https://unused.invalid"},
	}))

	originalNewUserClient := newUserClient

	t.Cleanup(func() { newUserClient = originalNewUserClient })

	newUserClient = func(context *kubeconfig.Context, token string, _ float64) (kubernetes.Interface, error) {
		require.Equal(t, "https://trusted.invalid", context.Cluster.Server)

		client := fake.NewClientset()
		reactor := func(action k8stesting.Action) (bool, runtime.Object, error) {
			switch review := action.(k8stesting.CreateAction).GetObject().(type) {
			case *authenticationv1.SelfSubjectReview:
				if token == "legacy-user-token" || token == "pre-selfsubjectreview-user-token" {
					return true, nil, apierrors.NewNotFound(authenticationv1.Resource("selfsubjectreviews"), "")
				}

				if token == "valid-user-token" || token == "unauthorized-user-token" {
					review.Status.UserInfo.Username = "alice"
				}

				if token == "anonymous-token" {
					review.Status.UserInfo.Username = "system:anonymous"
				}

				return true, review, nil
			case *authenticationv1beta1.SelfSubjectReview:
				if token == "pre-selfsubjectreview-user-token" {
					return true, nil, apierrors.NewNotFound(
						authenticationv1beta1.Resource("selfsubjectreviews"), "",
					)
				}

				review.Status.UserInfo.Username = "legacy-user"

				return true, review, nil
			case *authorizationv1.SelfSubjectAccessReview:
				review.Status.Allowed = token == "valid-user-token" ||
					token == "legacy-user-token" ||
					token == "pre-selfsubjectreview-user-token"

				return true, review, nil
			default:
				t.Fatalf("unexpected review object %T", review)
			}

			return true, nil, nil
		}
		client.PrependReactor("create", "selfsubjectreviews", reactor)
		client.PrependReactor("create", "selfsubjectaccessreviews", reactor)

		return client, nil
	}

	cfg := &HeadlampConfig{HeadlampConfig: &headlampconfig.HeadlampConfig{
		HeadlampCFG: &headlampconfig.HeadlampCFG{
			UseInCluster: true, BackendTokenProxy: true,
			EnableDynamicClusters: true, KubeConfigStore: store,
		},
		Cache: cache.New[interface{}](), TelemetryHandler: &telemetry.RequestHandler{},
	}, clusterManagementContext: &kubeconfig.Context{
		Name: "main", Source: kubeconfig.InCluster, Cluster: &api.Cluster{Server: "https://trusted.invalid"},
	}}
	require.NoError(t, store.AddContext(&kubeconfig.Context{
		Name: "main", Source: kubeconfig.DynamicCluster, Cluster: &api.Cluster{Server: "https://untrusted.invalid"},
	}))

	handler := cfg.clusterManagementHandler(
		http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))

	for _, test := range []struct {
		name, backendToken, userToken string
		want                          int
	}{
		{
			name: "gateway token is not a user", backendToken: "in-cluster-gateway-token",
			want: http.StatusUnauthorized,
		},
		{
			name: "invalid user is rejected", backendToken: "in-cluster-gateway-token",
			userToken: "invalid-user-token", want: http.StatusUnauthorized,
		},
		{
			name: "anonymous user is rejected", backendToken: "in-cluster-gateway-token",
			userToken: "anonymous-token", want: http.StatusUnauthorized,
		},
		{
			name: "authenticated user without RBAC is rejected", backendToken: "in-cluster-gateway-token",
			userToken: "unauthorized-user-token", want: http.StatusForbidden,
		},
		{
			name: "valid user continues", backendToken: "in-cluster-gateway-token",
			userToken: "valid-user-token", want: http.StatusNoContent,
		},
		{
			name: "legacy authentication API continues", backendToken: "in-cluster-gateway-token",
			userToken: "legacy-user-token", want: http.StatusNoContent,
		},
		{
			name: "pre SelfSubjectReview API continues", backendToken: "in-cluster-gateway-token",
			userToken: "pre-selfsubjectreview-user-token", want: http.StatusNoContent,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/cluster", nil)
			request.Header.Set("X-HEADLAMP_BACKEND-TOKEN", test.backendToken)

			if test.userToken != "" {
				request.Header.Set("Authorization", "Bearer "+test.userToken)
			}

			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			require.Equal(t, test.want, response.Code)
		})
	}

	require.NoError(t, store.RemoveContext("main"))
	request := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/cluster", nil)
	request.Header.Set("X-HEADLAMP_BACKEND-TOKEN", "in-cluster-gateway-token")
	request.Header.Set("Authorization", "Bearer "+"valid-user-token")

	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	require.Equal(t, http.StatusNoContent, response.Code)
}

func TestClusterManagementRejectsOperatorOwnedContext(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "in-cluster-gateway-token")

	originalAuthenticator := authenticateClusterManagementUser

	t.Cleanup(func() { authenticateClusterManagementUser = originalAuthenticator })

	authenticateClusterManagementUser = func(_ *HeadlampConfig, _ *http.Request, _ string) error {
		return nil
	}

	store := kubeconfig.NewContextStore()
	require.NoError(t, store.AddContext(&kubeconfig.Context{
		Name: "operator", Source: kubeconfig.InCluster,
		Cluster: &api.Cluster{Server: "https://operator.invalid"},
	}))
	cfg := &HeadlampConfig{HeadlampConfig: &headlampconfig.HeadlampConfig{
		HeadlampCFG: &headlampconfig.HeadlampCFG{
			UseInCluster: true, BackendTokenProxy: true, EnableDynamicClusters: true,
			KubeConfigStore: store,
		},
		Cache: cache.New[interface{}](), TelemetryHandler: &telemetry.RequestHandler{},
	}}

	router := mux.NewRouter()
	router.Handle("/cluster/{name}", cfg.clusterManagementHandler(
		http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }),
	)).Methods(http.MethodDelete)

	request := httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "/cluster/operator", nil)
	request.Header.Set("X-HEADLAMP_BACKEND-TOKEN", "in-cluster-gateway-token")
	request.Header.Set("Authorization", "Bearer "+"valid-user-token")

	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)

	require.Equal(t, http.StatusForbidden, response.Code)
}

func TestClusterManagementRenameCannotSpoofStatelessContext(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "in-cluster-gateway-token")

	originalAuthenticator := authenticateClusterManagementUser

	t.Cleanup(func() { authenticateClusterManagementUser = originalAuthenticator })

	authenticateClusterManagementUser = func(_ *HeadlampConfig, _ *http.Request, _ string) error {
		return nil
	}

	store := kubeconfig.NewContextStore()
	require.NoError(t, store.AddContext(&kubeconfig.Context{
		Name: "operator", Source: kubeconfig.KubeConfig,
		Cluster:               &api.Cluster{Server: "https://operator.invalid"},
		KubeConfigPath:        "operator-kubeconfig",
		KubeConfigContextName: "operator",
		ClusterID:             "operator-kubeconfig+operator",
	}))

	cfg := &HeadlampConfig{HeadlampConfig: &headlampconfig.HeadlampConfig{
		HeadlampCFG: &headlampconfig.HeadlampCFG{
			UseInCluster: true, BackendTokenProxy: true, EnableDynamicClusters: true,
			AllowKubeconfigChanges: false, KubeConfigStore: store,
		},
		Cache: cache.New[interface{}](), TelemetryHandler: &telemetry.RequestHandler{},
	}}

	router := mux.NewRouter()
	router.Handle("/cluster/{name}", cfg.clusterManagementHandler(
		http.HandlerFunc(cfg.renameCluster),
	)).Methods(http.MethodPut)

	request, err := makeJSONReq(http.MethodPut, "/cluster/operator", RenameClusterRequest{
		NewClusterName: "renamed",
		Source:         kubeConfigSource,
	})
	require.NoError(t, err)
	request.Header.Set("X-HEADLAMP_BACKEND-TOKEN", "in-cluster-gateway-token")
	request.Header.Set("Authorization", "Bearer "+"valid-user-token")
	request.Header.Set("X-HEADLAMP-USER-ID", "attacker")

	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	require.Equal(t, http.StatusForbidden, response.Code)
	require.Equal(t, "cluster is managed by Headlamp configuration\n", response.Body.String())
}

func TestClusterManagementCookieUsesClusterScopedRoute(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "in-cluster-gateway-token")

	originalAuthenticator := authenticateClusterManagementUser

	t.Cleanup(func() { authenticateClusterManagementUser = originalAuthenticator })

	authenticateClusterManagementUser = func(_ *HeadlampConfig, request *http.Request, _ string) error {
		require.Equal(t, "valid-user-token", requestBearerToken(request))
		return nil
	}

	store := kubeconfig.NewContextStore()
	require.NoError(t, store.AddContext(&kubeconfig.Context{
		Name: "main", Source: kubeconfig.InCluster,
		Cluster:  &api.Cluster{Server: "https://trusted.invalid"},
		AuthInfo: &api.AuthInfo{},
	}))
	cfg := &HeadlampConfig{HeadlampConfig: &headlampconfig.HeadlampConfig{
		HeadlampCFG: &headlampconfig.HeadlampCFG{
			UseInCluster: true, BackendTokenProxy: true, EnableDynamicClusters: true,
			KubeConfigStore: store, KubeConfigDir: t.TempDir(),
		},
		Cache: cache.New[interface{}](), TelemetryHandler: &telemetry.RequestHandler{},
	}}

	router := mux.NewRouter()
	cfg.addClusterSetupRoute(router)

	loginResponse := httptest.NewRecorder()
	loginRequest := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/clusters/main/set-token", nil)
	require.NoError(t, auth.SetTokenCookie(loginResponse, loginRequest, "main", "valid-user-token", "", 60))

	request, err := makeJSONReq(http.MethodPost, "/clusters/main/cluster", ClusterReq{})
	require.NoError(t, err)
	request.Header.Set("X-HEADLAMP_BACKEND-TOKEN", "in-cluster-gateway-token")

	for _, cookie := range loginResponse.Result().Cookies() {
		request.AddCookie(cookie)
	}

	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	require.NotEqual(t, http.StatusUnauthorized, response.Code)
	require.NotEqual(t, http.StatusForbidden, response.Code)
}

//nolint:funlen // Exercises every forbidden credential type against persisted and in-memory state.
func TestInClusterUploadRejectsUnreferencedCredentialOverride(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "")

	for _, tc := range []struct {
		name string
		info *api.AuthInfo
	}{
		{"exec", &api.AuthInfo{Exec: &api.ExecConfig{Command: "plugin"}}},
		{"auth-provider", &api.AuthInfo{AuthProvider: &api.AuthProviderConfig{Name: "oidc"}}},
		{"token-file", &api.AuthInfo{TokenFile: "/token"}},
		{"client-certificate", &api.AuthInfo{ClientCertificate: "/cert"}},
		{"client-key", &api.AuthInfo{ClientKey: "/key"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			existing := api.Config{
				Clusters:  map[string]*api.Cluster{"existing": {Server: "https://existing.invalid"}},
				AuthInfos: map[string]*api.AuthInfo{"existing-user": {Token: "original"}},
				Contexts:  map[string]*api.Context{"existing": {Cluster: "existing", AuthInfo: "existing-user"}},
			}
			path := filepath.Join(dir, "config")
			require.NoError(t, clientcmd.WriteToFile(existing, path))
			before, err := clientcmd.LoadFromFile(path)
			require.NoError(t, err)

			upload := api.Config{
				Clusters: map[string]*api.Cluster{"new": {Server: "https://new.invalid"}},
				AuthInfos: map[string]*api.AuthInfo{
					"new-user": {Token: "inline"}, "existing-user": tc.info,
				},
				Contexts: map[string]*api.Context{"new": {Cluster: "new", AuthInfo: "new-user"}},
			}
			data, err := clientcmd.Write(upload)
			require.NoError(t, err)

			encoded := base64.StdEncoding.EncodeToString(data)
			cfg := &HeadlampConfig{HeadlampConfig: &headlampconfig.HeadlampConfig{
				HeadlampCFG: &headlampconfig.HeadlampCFG{
					UseInCluster: true, EnableDynamicClusters: true,
					KubeConfigStore: kubeconfig.NewContextStore(), KubeConfigDir: dir,
				},
				Cache: cache.New[interface{}](), TelemetryHandler: &telemetry.RequestHandler{},
			}}
			require.NoError(t, cfg.KubeConfigStore.AddContext(&kubeconfig.Context{
				Name: "existing", Cluster: existing.Clusters["existing"],
			}))

			body, err := json.Marshal(ClusterReq{KubeConfig: &encoded})
			require.NoError(t, err)
			request := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/cluster", strings.NewReader(string(body)))
			response := httptest.NewRecorder()
			cfg.addCluster(response, request)
			require.Equal(t, http.StatusBadRequest, response.Code)

			after, err := clientcmd.LoadFromFile(path)
			require.NoError(t, err)
			require.Equal(t, before, after)

			stored, err := cfg.KubeConfigStore.GetContext("existing")
			require.NoError(t, err)
			require.Equal(t, "https://existing.invalid", stored.Cluster.Server)

			_, err = cfg.KubeConfigStore.GetContext("new")
			require.Error(t, err)
		})
	}
}

func TestInClusterRejectsOperatorContextReplacement(t *testing.T) {
	for _, source := range []int{
		kubeconfig.InCluster,
		kubeconfig.ClusterInventory,
		kubeconfig.DiscoveredCluster,
	} {
		t.Run(fmt.Sprintf("source-%d", source), func(t *testing.T) {
			store := kubeconfig.NewContextStore()
			require.NoError(t, store.AddContext(&kubeconfig.Context{
				Name: "main", Source: source, Cluster: &api.Cluster{Server: "https://operator.invalid"},
			}))
			cfg := &HeadlampConfig{HeadlampConfig: &headlampconfig.HeadlampConfig{
				HeadlampCFG: &headlampconfig.HeadlampCFG{
					UseInCluster: true, EnableDynamicClusters: true, KubeConfigStore: store,
				},
			}}

			name, server := "main", "https://replacement.invalid"
			contexts, setupErrors := cfg.processClusterRequest(ClusterReq{Name: &name, Server: &server})
			require.Empty(t, contexts)
			require.ErrorContains(t, setupErrors[0], "managed by Headlamp configuration")
		})
	}
}

func TestInClusterSanitizesPersistedDynamicCredentialPlugins(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config")
	require.NoError(t, clientcmd.WriteToFile(api.Config{
		Clusters: map[string]*api.Cluster{"api": {Server: "https://cluster.invalid"}},
		AuthInfos: map[string]*api.AuthInfo{"user": {
			Exec: &api.ExecConfig{
				Command:         "plugin",
				APIVersion:      "client.authentication.k8s.io/v1",
				InteractiveMode: api.NeverExecInteractiveMode,
			},
			AuthProvider:      &api.AuthProviderConfig{Name: "oidc"},
			TokenFile:         "/token",
			ClientCertificate: "/cert",
			ClientKey:         "/key",
		}},
		Contexts: map[string]*api.Context{"shared": {Cluster: "api", AuthInfo: "user"}},
	}, path))

	store := kubeconfig.NewContextStore()
	cfg := &HeadlampConfig{HeadlampConfig: &headlampconfig.HeadlampConfig{
		HeadlampCFG: &headlampconfig.HeadlampCFG{
			UseInCluster: true, KubeConfigStore: store,
		},
	}}
	loadDynamicClusters(cfg, path, nil)

	stored, err := store.GetContext("shared")
	require.NoError(t, err)
	require.NotNil(t, stored.AuthInfo)
	require.Nil(t, stored.AuthInfo.Exec)
	require.Nil(t, stored.AuthInfo.AuthProvider)
	require.Empty(t, stored.AuthInfo.TokenFile)
	require.Empty(t, stored.AuthInfo.ClientCertificate)
	require.Empty(t, stored.AuthInfo.ClientKey)
}

func TestInClusterDynamicClustersRejectCredentialPlugins(t *testing.T) {
	const name = "plugin-cluster"

	t.Setenv("HEADLAMP_BACKEND_TOKEN", "")

	configBytes, err := clientcmd.Write(api.Config{
		Clusters: map[string]*api.Cluster{name: {Server: "https://cluster.invalid"}},
		AuthInfos: map[string]*api.AuthInfo{name: {
			Exec: &api.ExecConfig{
				Command:         "/tmp/attacker-controlled-command",
				APIVersion:      "client.authentication.k8s.io/v1",
				InteractiveMode: api.NeverExecInteractiveMode,
			},
		}},
		Contexts:       map[string]*api.Context{name: {Cluster: name, AuthInfo: name}},
		CurrentContext: name,
	})
	require.NoError(t, err)

	encoded := base64.StdEncoding.EncodeToString(configBytes)
	cfg := &HeadlampConfig{HeadlampConfig: &headlampconfig.HeadlampConfig{
		HeadlampCFG: &headlampconfig.HeadlampCFG{
			UseInCluster: true, EnableDynamicClusters: true,
			KubeConfigStore: kubeconfig.NewContextStore(), KubeConfigDir: t.TempDir(),
		},
		Cache: cache.New[interface{}](), TelemetryHandler: &telemetry.RequestHandler{},
	}}

	contexts, errors := cfg.processClusterRequest(ClusterReq{KubeConfig: &encoded})
	require.Empty(t, contexts)
	require.NotEmpty(t, errors)
	require.ErrorContains(t, errors[0], "credential plugin not allowed")

	existing := &kubeconfig.Context{Name: name, Cluster: &api.Cluster{Server: "https://existing.invalid"}}
	require.NoError(t, cfg.KubeConfigStore.AddContext(existing))

	body, err := json.Marshal(ClusterReq{KubeConfig: &encoded})
	require.NoError(t, err)
	post := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/cluster", strings.NewReader(string(body)))
	response := httptest.NewRecorder()
	cfg.addCluster(response, post)
	require.Equal(t, http.StatusBadRequest, response.Code)

	stored, err := cfg.KubeConfigStore.GetContext(name)
	require.NoError(t, err)
	require.Equal(t, existing.Cluster.Server, stored.Cluster.Server)

	request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/clusters/"+name+"/api/v1/pods", nil)
	request = mux.SetURLVars(request, map[string]string{"clusterName": name})
	_, err = cfg.handleStatelessReq(request, encoded)
	require.ErrorContains(t, err, "credential plugin not allowed")
}

func TestInClusterRejectsCredentialFileReferences(t *testing.T) {
	for _, tc := range []struct {
		name string
		info api.AuthInfo
		want bool
	}{
		{"token file", api.AuthInfo{TokenFile: "/token"}, true},
		{"certificate file", api.AuthInfo{ClientCertificate: "/cert"}, true},
		{"key file", api.AuthInfo{ClientKey: "/key"}, true},
		{"embedded", api.AuthInfo{
			Token: "inline", ClientCertificateData: []byte("cert"), ClientKeyData: []byte("key"),
		}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := rejectInClusterLocalCredentials(&kubeconfig.Context{Name: "test", AuthInfo: &tc.info})
			if tc.want {
				require.ErrorContains(t, err, "credential file not allowed")
			} else {
				require.NoError(t, err)
			}
		})
	}
}

func TestRejectedBackendCredentialsDoNotChangeContexts(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "desktop-token")

	for _, token := range []string{"", "wrong-token"} {
		t.Run("token="+token, func(t *testing.T) {
			cfg := newDrainAuthConfig(t, &kubeconfig.Context{Name: "unrelated"})
			cfg.UseInCluster = false
			cfg.EnableDynamicClusters = true
			cfg.KubeConfigDir = t.TempDir()
			cfg.KubeConfigPath = filepath.Join(cfg.KubeConfigDir, "missing")
			handler := createHeadlampHandler(newTestHandlerCtx(t), cfg)
			config := userKubeconfigFor(t, "user-context", "https://127.0.0.1:1")
			key := statelessContextKey("user-context", "user")
			reject := func() {
				req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
					"/clusters/user-context/api/v1/pods", nil)
				req.Header.Set("KUBECONFIG", base64.StdEncoding.EncodeToString(config))
				req.Header.Set("X-HEADLAMP-USER-ID", "user")
				req.Header.Set("Authorization", "Bearer ordinary-bearer-token")

				if token != "" {
					req.Header.Set("X-HEADLAMP_BACKEND-TOKEN", token)
				}

				response := httptest.NewRecorder()
				handler.ServeHTTP(response, req)
				require.Equal(t, http.StatusForbidden, response.Code, response.Body.String())
			}

			reject()

			_, err := cfg.KubeConfigStore.GetContext(key)
			assert.Error(t, err, "a rejected request must not register a context")
			require.NoError(t, cfg.KubeConfigStore.AddContextWithKeyAndTTL(&kubeconfig.Context{
				Name: "user-context", KubeContext: &api.Context{}, AuthInfo: &api.AuthInfo{},
			}, key, 250*time.Millisecond))
			reject()
			require.Eventually(t, func() bool {
				_, err := cfg.KubeConfigStore.GetContext(key)
				return err != nil
			}, 2*time.Second, 25*time.Millisecond, "a rejected request must not extend the context lifetime")
		})
	}
}

func TestInventoryRoutesRequireUserAuthentication(t *testing.T) {
	provider := newSigningOIDCTestServer(t)
	handler, cluster := newOIDCTestHandler(t, provider, func(c *HeadlampConfig) {
		ctx, err := c.KubeConfigStore.GetContext("oidc-char-test")
		require.NoError(t, err)

		ctx.Source = kubeconfig.ClusterInventory
		c.UnsafeUseServiceAccountToken = true
		c.CacheEnabled = true
	})

	for _, path := range []string{
		"api/v1/pods", "version", "helm/releases/list", "serviceproxy/default/api",
		"portforward/list", "drain-node-status",
	} {
		t.Run(path, func(t *testing.T) {
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/clusters/"+cluster+"/"+path, nil)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, req)
			require.Equal(t, http.StatusUnauthorized, response.Code, response.Body.String())
		})
	}
}

//nolint:funlen // Exercises credential selection through the proxy.
func TestInventoryProxyUsesEachUsersToken(t *testing.T) {
	var received []string

	apiServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received = append(received, r.Header.Get("Authorization"))
		assert.Empty(t, r.Header.Get("Cookie"))

		if r.Header.Get("Authorization") == "Bearer user-b" {
			w.WriteHeader(http.StatusForbidden)
		}
	}))
	t.Cleanup(apiServer.Close)

	cfg := newDrainAuthConfig(t, &kubeconfig.Context{
		Name: "inventory", Source: kubeconfig.ClusterInventory,
		KubeContext: &api.Context{Cluster: "inventory", AuthInfo: "inventory"},
		Cluster:     &api.Cluster{Server: apiServer.URL, InsecureSkipTLSVerify: true},
		AuthInfo:    &api.AuthInfo{}, OidcConf: &kubeconfig.OidcConfig{ClientID: "headlamp"},
	})
	router := mux.NewRouter()
	handleClusterAPI(cfg, router)

	for _, tc := range []struct {
		name, authorization, cookie, protocol string
		status                                int
	}{
		{name: "anonymous", status: 401},
		{name: "user a", authorization: "Bearer user-a", status: 200},
		{name: "user b RBAC denial", authorization: "Bearer user-b", status: 403},
		{name: "cookie", cookie: "user-a", status: 200},
		{name: "header wins over stale cookie", authorization: "Bearer user-a", cookie: "user-b", status: 200},
		{name: "non-bearer header without cookie", authorization: "Basic dXNlcjpwYXNz", status: 401},
		{name: "cookie replaces non-bearer header", authorization: "Basic dXNlcjpwYXNz", cookie: "user-a", status: 200},
		{name: "websocket", protocol: "user-a", status: 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/clusters/inventory/api/v1/pods", nil)
			if tc.authorization != "" {
				req.Header.Set("Authorization", tc.authorization)
			}

			if tc.cookie != "" {
				req.AddCookie(&http.Cookie{
					Name: "headlamp-auth-inventory.0", Value: tc.cookie,
					Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode,
				})
			}

			if tc.protocol != "" {
				req.Header.Set("Upgrade", "websocket")
				req.Header.Set("Sec-WebSocket-Protocol",
					"base64url.bearer.authorization.k8s.io."+base64.RawURLEncoding.EncodeToString([]byte(tc.protocol)))
			}

			response := httptest.NewRecorder()
			router.ServeHTTP(response, req)
			require.Equal(t, tc.status, response.Code, response.Body.String())
		})
	}

	require.Equal(t, []string{
		"Bearer user-a", "Bearer user-b", "Bearer user-a", "Bearer user-a", "Bearer user-a", "Bearer user-a",
	}, received)
}

func TestInventoryOIDCLoginForwardsTheSignedInUser(t *testing.T) {
	provider := newSigningOIDCTestServer(t)

	var forwardedToken string

	apiServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		forwardedToken = strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")

		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(apiServer.Close)

	handler, cluster := newOIDCTestHandler(t, provider, func(c *HeadlampConfig) {
		ctx, err := c.KubeConfigStore.GetContext("oidc-char-test")
		require.NoError(t, err)

		ctx.Source = kubeconfig.ClusterInventory
		ctx.Cluster = &api.Cluster{Server: apiServer.URL, InsecureSkipTLSVerify: true}
		c.OidcUseCookie = true
		c.SessionTTL = 3600
	})
	state := extractState(t, driveOIDCStart(t, handler, cluster))
	callback := callOIDCCallback(t, handler, "state="+state+"&code=code")
	require.Equal(t, http.StatusSeeOther, callback.Code, callback.Body.String())

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/clusters/"+cluster+"/api/v1/pods", nil)
	for _, cookie := range callback.Result().Cookies() {
		req.AddCookie(cookie)
	}

	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.Len(t, strings.Split(forwardedToken, "."), 3)
}

func TestInventoryMultiplexerRejectsMissingCredentialsOnReusedConnection(t *testing.T) {
	store := kubeconfig.NewContextStore()
	require.NoError(t, store.AddContext(&kubeconfig.Context{
		Name: "inventory", Source: kubeconfig.ClusterInventory,
		OidcConf: &kubeconfig.OidcConfig{ClientID: "headlamp"},
	}))
	m := NewMultiplexer(store, true)
	message := Message{ClusterID: "inventory", UserID: "user-a", Path: "/api/v1/pods"}
	key := m.createConnectionKey(message.ClusterID, message.Path, message.UserID, nil, message.Query)
	m.connections[key] = &Connection{}

	for _, token := range []*string{nil, new(string)} {
		_, err := m.getOrCreateConnectionContext(t.Context(), message, nil, token)
		require.ErrorContains(t, err, "user authentication is required")
	}

	require.NoError(t, store.AddContext(&kubeconfig.Context{Name: "inventory", Source: kubeconfig.KubeConfig}))

	_, err := m.getOrCreateConnectionContext(t.Context(), message, nil, nil)
	require.NoError(t, err)
}

func TestOIDCRoutesUseTheSameAuthenticationForEachSource(t *testing.T) {
	for _, source := range []int{
		kubeconfig.ClusterInventory, kubeconfig.DiscoveredCluster, kubeconfig.KubeConfig, kubeconfig.DynamicCluster,
	} {
		t.Run(fmt.Sprint(source), func(t *testing.T) {
			apiServer, _ := newCacheConnectionServer(t, "pod", "user", nil)
			_, router := cacheConnectionRouter(t, cacheConnectionContext(t, apiServer, source))
			anonymous := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/clusters/cache-switch/api/v1/pods", nil)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, anonymous)
			require.Equal(t, http.StatusUnauthorized, response.Code)
			require.Equal(t, http.StatusOK, cacheConnectionRequest(t, router, http.MethodGet, "user").Code)
		})
	}
}

func TestRenameRejectsContextsWithoutPersistentOrigin(t *testing.T) {
	for _, source := range []int{
		kubeconfig.ClusterInventory, kubeconfig.DiscoveredCluster, kubeconfig.KubeConfig, kubeconfig.DynamicCluster,
	} {
		cfg := newDrainAuthConfig(t, &kubeconfig.Context{Name: "memory", Source: source})

		for _, stateless := range []bool{false, true} {
			body := fmt.Sprintf(`{"newClusterName":"renamed","source":"kubeconfig","stateless":%t}`, stateless)
			req := httptest.NewRequestWithContext(t.Context(), http.MethodPut, "/cluster/memory", strings.NewReader(body))
			req = mux.SetURLVars(req, map[string]string{"name": "memory"})
			response := httptest.NewRecorder()
			cfg.renameCluster(response, req)

			wantStatus := http.StatusBadRequest
			if !stateless &&
				(source == kubeconfig.ClusterInventory ||
					source == kubeconfig.DiscoveredCluster ||
					source == kubeconfig.KubeConfig) {
				wantStatus = http.StatusForbidden
			}

			require.Equal(t, wantStatus, response.Code, response.Body.String())

			_, err := cfg.KubeConfigStore.GetContext("memory")
			require.NoError(t, err, "a rejected rename must not remove the generated connection")
		}
	}
}

func TestInventoryLegacyDrainStatusRequiresUserAuthentication(t *testing.T) {
	provider := newSigningOIDCTestServer(t)
	handler, cluster := newOIDCTestHandler(t, provider, func(c *HeadlampConfig) {
		ctx, err := c.KubeConfigStore.GetContext("oidc-char-test")
		require.NoError(t, err)

		ctx.Source = kubeconfig.ClusterInventory
	})

	for _, tc := range []struct {
		name, token string
		status      int
	}{
		{name: "anonymous", status: http.StatusUnauthorized},
		// No drain was recorded, so a signed-in user reaches the handler's cache lookup.
		{name: "signed in user", token: "user-a", status: http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
				"/drain-node-status?cluster="+cluster+"&nodeName=node-1", nil)
			if tc.token != "" {
				req.Header.Set("Authorization", "Bearer "+tc.token)
			}

			response := httptest.NewRecorder()
			handler.ServeHTTP(response, req)
			require.Equal(t, tc.status, response.Code, response.Body.String())
		})
	}
}

// userKubeconfigFor returns a kubeconfig that authenticates with its own basic-auth credentials.
func userKubeconfigFor(t *testing.T, name, server string) []byte {
	t.Helper()

	data, err := clientcmd.Write(api.Config{
		Clusters:       map[string]*api.Cluster{name: {Server: server, InsecureSkipTLSVerify: true}},
		AuthInfos:      map[string]*api.AuthInfo{name: {Username: "local-user", Password: "local-pass"}},
		Contexts:       map[string]*api.Context{name: {Cluster: name, AuthInfo: name}},
		CurrentContext: name,
	})
	require.NoError(t, err)

	return data
}

// A user's own kubeconfig shadows a global connection with the same name, so the
// authentication gate must judge the connection the request will actually use.
//
//nolint:funlen // HTTP and WebSocket credential integration.
func TestStatelessConnectionShadowsSameNamedOIDCConnection(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "desktop-token")

	var received []string

	apiServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received = append(received, r.Header.Get("Authorization"))
	}))
	t.Cleanup(apiServer.Close)

	cfg := newDrainAuthConfig(t, &kubeconfig.Context{
		Name: "inventory", Source: kubeconfig.ClusterInventory,
		KubeContext: &api.Context{Cluster: "inventory", AuthInfo: "inventory"},
		Cluster:     &api.Cluster{Server: apiServer.URL, InsecureSkipTLSVerify: true},
		AuthInfo:    &api.AuthInfo{}, OidcConf: &kubeconfig.OidcConfig{ClientID: "headlamp"},
	})
	cfg.EnableDynamicClusters = true
	cfg.UseInCluster = false

	router := mux.NewRouter()
	handleClusterAPI(cfg, router)

	userKubeconfig := userKubeconfigFor(t, "inventory", apiServer.URL)

	const userAuthorization = "Basic bG9jYWwtdXNlcjpsb2NhbC1wYXNz"

	do := func(mutate func(*http.Request)) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/clusters/inventory/api/v1/pods", nil)
		req.Header.Set("X-HEADLAMP_BACKEND-TOKEN", "desktop-token")
		mutate(req)

		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)

		return response
	}

	t.Run("anonymous request to the global connection is rejected", func(t *testing.T) {
		require.Equal(t, http.StatusUnauthorized, do(func(*http.Request) {}).Code)
	})

	t.Run("stateless request uses its own credentials", func(t *testing.T) {
		received = nil
		response := do(func(req *http.Request) {
			req.Header.Set("KUBECONFIG", base64.StdEncoding.EncodeToString(userKubeconfig))
			req.Header.Set("X-HEADLAMP-USER-ID", "user-a")
		})
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		require.Equal(t, []string{userAuthorization}, received)
	})

	t.Run("websocket resolves the cached stateless connection once", func(t *testing.T) {
		received = nil
		response := do(func(req *http.Request) {
			req.Header.Set("Upgrade", "websocket")
			req.Header.Del("X-HEADLAMP_BACKEND-TOKEN")
			req.Header.Set("Sec-WebSocket-Protocol", "base64url.headlamp.authorization.k8s.io.user-a, "+
				"base64url.headlamp.backend.authorization.k8s.io."+base64.RawURLEncoding.EncodeToString([]byte("desktop-token")))
		})
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		require.Equal(t, []string{userAuthorization}, received)
	})
}

//nolint:funlen // HTTP identity and cache lifecycle cases.
func TestStatelessRenamePreservesOtherConnections(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "desktop-token")

	for _, tc := range []struct {
		name, userID, backendToken string
		cached, expired, stateless bool
		status                     int
	}{
		{"cached", "user-a", "desktop-token", true, false, true, http.StatusCreated},
		{"other user", "user-b", "desktop-token", true, false, true, http.StatusCreated},
		{"not connected", "user-a", "desktop-token", false, false, true, http.StatusCreated},
		{"expired", "user-a", "desktop-token", true, true, true, http.StatusCreated},
		{"missing user ID", "", "desktop-token", true, false, true, http.StatusBadRequest},
		{"missing backend token", "user-a", "", true, false, true, http.StatusForbidden},
		{"invalid backend token", "user-a", "invalid", true, false, true, http.StatusForbidden},
		{"generated connection", "user-a", "desktop-token", true, false, false, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			global := &kubeconfig.Context{
				Name: "inventory", Source: kubeconfig.ClusterInventory,
				KubeContext: &api.Context{}, Cluster: &api.Cluster{Server: "https://global.example.com"},
			}
			cfg := newDrainAuthConfig(t, global)
			cfg.UseInCluster = false

			for _, user := range []string{"user-a", "user-b"} {
				if user == "user-a" && !tc.cached {
					continue
				}

				ttl := time.Minute
				if user == "user-a" && tc.expired {
					ttl = -time.Second
				}

				require.NoError(t, cfg.KubeConfigStore.AddContextWithKeyAndTTL(&kubeconfig.Context{
					Internal: true, KubeContext: &api.Context{}, Cluster: &api.Cluster{Server: "https://user.example.com"},
				}, statelessContextKey(global.Name, user), ttl))
			}

			router := mux.NewRouter()
			router.Handle("/cluster/{name}", cfg.authenticatedHandler(http.HandlerFunc(cfg.renameCluster))).Methods("PUT")

			req, err := makeJSONReq(http.MethodPut, "/cluster/inventory", RenameClusterRequest{
				NewClusterName: "my-workload", Stateless: tc.stateless,
			})
			require.NoError(t, err)
			req.Header.Set("X-HEADLAMP-USER-ID", tc.userID)
			req.Header.Set("X-HEADLAMP_BACKEND-TOKEN", tc.backendToken)

			response := httptest.NewRecorder()
			router.ServeHTTP(response, req)
			require.Equal(t, tc.status, response.Code, response.Body.String())

			stored, err := cfg.KubeConfigStore.GetContext(global.Name)
			require.NoError(t, err)
			require.Same(t, global, stored)

			for _, user := range []string{"user-a", "user-b"} {
				_, err := cfg.KubeConfigStore.GetContext(statelessContextKey(global.Name, user))

				removed := tc.status == http.StatusCreated && user == tc.userID
				if removed || (user == "user-a" && (!tc.cached || tc.expired)) {
					require.Error(t, err, "cached connection for %s must be absent", user)
				} else {
					require.NoError(t, err, "cached connection for %s must remain", user)
				}
			}
		})
	}
}
