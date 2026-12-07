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
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gorilla/mux"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/auth"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/kubeconfig"
	authenticationv1 "k8s.io/api/authentication/v1"
	authenticationv1beta1 "k8s.io/api/authentication/v1beta1"
	authorizationv1 "k8s.io/api/authorization/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
)

var errUserAuthRequired = errors.New("user authentication is required for this OIDC connection")

var errClusterManagementNotAllowed = errors.New("user is not authorized to manage Headlamp clusters")

var errSelfSubjectReviewUnavailable = errors.New("SelfSubjectReview is unavailable")

func authenticateInClusterUser(
	c *HeadlampConfig,
	r *http.Request,
	token string,
) (kubernetes.Interface, string, error) {
	inClusterContext := c.clusterManagementContext
	if inClusterContext == nil {
		return nil, "", errors.New("in-cluster authentication context is unavailable")
	}

	client, err := newUserClient(inClusterContext, token, 1)
	if err != nil {
		return nil, "", err
	}

	authContext, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	username, err := authenticateClusterManagementIdentity(authContext, client)
	if err != nil {
		return nil, "", err
	}

	return client, username, nil
}

var authenticateClusterManagementUser = func(c *HeadlampConfig, r *http.Request, token string) error {
	inClusterContext := c.clusterManagementContext
	if inClusterContext == nil {
		return errors.New("in-cluster authentication context is unavailable")
	}

	client, err := newUserClient(inClusterContext, token, 1)
	if err != nil {
		return err
	}

	authContext, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	username, identityErr := authenticateClusterManagementIdentity(authContext, client)
	if identityErr != nil && !errors.Is(identityErr, errSelfSubjectReviewUnavailable) {
		return identityErr
	}

	accessReview, err := client.AuthorizationV1().SelfSubjectAccessReviews().Create(
		authContext,
		&authorizationv1.SelfSubjectAccessReview{
			Spec: authorizationv1.SelfSubjectAccessReviewSpec{
				ResourceAttributes: &authorizationv1.ResourceAttributes{
					Group:    "headlamp.k8s.io",
					Resource: "cluster-management",
					Verb:     "update",
				},
			},
		},
		metav1.CreateOptions{},
	)
	if err != nil {
		return errors.Join(identityErr, err)
	}

	if !accessReview.Status.Allowed {
		return fmt.Errorf("%w: %s", errClusterManagementNotAllowed, username)
	}

	return nil
}

func authenticateClusterManagementIdentity(ctx context.Context, client kubernetes.Interface) (string, error) {
	review, err := client.AuthenticationV1().SelfSubjectReviews().Create(
		ctx,
		&authenticationv1.SelfSubjectReview{},
		metav1.CreateOptions{},
	)
	if err == nil {
		return validateClusterManagementIdentity(review.Status.UserInfo.Username)
	}

	legacyReview, legacyErr := client.AuthenticationV1beta1().SelfSubjectReviews().Create(
		ctx,
		&authenticationv1beta1.SelfSubjectReview{},
		metav1.CreateOptions{},
	)
	if legacyErr != nil {
		if (apierrors.IsNotFound(err) || apierrors.IsMethodNotSupported(err)) &&
			(apierrors.IsNotFound(legacyErr) || apierrors.IsMethodNotSupported(legacyErr)) {
			return "", errSelfSubjectReviewUnavailable
		}

		return "", errors.Join(err, legacyErr)
	}

	return validateClusterManagementIdentity(legacyReview.Status.UserInfo.Username)
}

func validateClusterManagementIdentity(username string) (string, error) {
	if username == "" || username == "system:anonymous" {
		return "", errors.New("authenticated user identity is empty or anonymous")
	}

	return username, nil
}

type requestCredentialSourceKey struct{}

func isBrowserCookieCredential(r *http.Request) bool {
	source, ok := r.Context().Value(requestCredentialSourceKey{}).(string)

	return !ok || source == "cookie"
}

// authenticatedHandler validates the desktop credential before resolving a
// connection, since stateless resolution can register a context or renew its TTL.
func (c *HeadlampConfig) authenticatedHandler(next http.Handler) http.Handler {
	return auth.NewBackendTokenMiddleware(c.UseInCluster)(c.requireUserAuthentication(next))
}

// clusterManagementHandler keeps desktop cluster-management behavior intact
// while requiring an independently authenticated Kubernetes user in-cluster.
// The auto-injected backend token identifies the gateway only and never serves
// as proof of caller identity.
func (c *HeadlampConfig) clusterManagementHandler(next http.Handler) http.Handler {
	return auth.NewBackendTokenMiddleware(c.UseInCluster)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !c.UseInCluster {
			next.ServeHTTP(w, r)
			return
		}

		token := c.proxyAuthToken(r)
		if token == "" {
			token = requestBearerToken(r)
		}

		if token == "" {
			http.Error(w, "user authentication is required for cluster management", http.StatusUnauthorized)
			return
		}

		if err := authenticateClusterManagementUser(c, r, token); err != nil {
			status := http.StatusUnauthorized
			if errors.Is(err, errClusterManagementNotAllowed) {
				status = http.StatusForbidden
			}

			http.Error(w, "failed to authenticate or authorize user", status)

			return
		}

		if c.operatorOwnedClusterManagementRequest(r) {
			http.Error(w, "cluster is managed by Headlamp configuration", http.StatusForbidden)
			return
		}

		next.ServeHTTP(w, r)
	}))
}

func (c *HeadlampConfig) operatorOwnedClusterManagementRequest(r *http.Request) bool {
	name := mux.Vars(r)["name"]
	if name == "" {
		return false
	}

	pathTemplate, _ := mux.CurrentRoute(r).GetPathTemplate()
	if r.Method == http.MethodPut && !strings.HasSuffix(pathTemplate, "/tags") {
		// Stateless renames are authorized separately after the request body
		// proves that the per-browser context, rather than the named shared
		// context, is the mutation target.
		return false
	}

	return c.operatorOwnedClusterContext(name)
}

func (c *HeadlampConfig) operatorOwnedClusterContext(name string) bool {
	context, err := c.KubeConfigStore.GetContext(name)
	if err != nil {
		return false
	}

	switch context.Source {
	case kubeconfig.InCluster, kubeconfig.ClusterInventory, kubeconfig.DiscoveredCluster:
		return true
	case kubeconfig.KubeConfig:
		return !c.AllowKubeconfigChanges
	default:
		return false
	}
}

func (c *HeadlampConfig) inClusterUserHandler(next http.Handler) http.Handler {
	return auth.NewBackendTokenMiddleware(c.UseInCluster)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !c.UseInCluster {
			next.ServeHTTP(w, r)
			return
		}

		token := c.proxyAuthToken(r)
		if token == "" {
			token = requestBearerToken(r)
		}

		if token == "" {
			http.Error(w, "user authentication is required", http.StatusUnauthorized)
			return
		}

		if _, _, err := validateInClusterUser(c, r, token); err != nil {
			http.Error(w, "failed to authenticate user", http.StatusUnauthorized)
			return
		}

		next.ServeHTTP(w, r)
	}))
}

var validateInClusterUser = authenticateInClusterUser

// requestClusterName returns the cluster a request targets: the {clusterName}
// route variable, or the cluster query of the legacy drain status route.
func requestClusterName(r *http.Request, pathTemplate string) string {
	if clusterName := mux.Vars(r)["clusterName"]; clusterName != "" {
		return clusterName
	}

	if strings.HasSuffix(pathTemplate, "/drain-node-status") {
		return r.URL.Query().Get("cluster")
	}

	return ""
}

// resolveRequestContext returns the connection the request will use. A user's own
// kubeconfig shadows a global connection with the same name, so the lookup follows
// the handlers' resolution. The result is attached to the returned request: the
// WebSocket user-id subprotocol is consumed on first use and must not be resolved twice.
// It returns nil when the cluster is unknown, leaving the error to the handler.
func (c *HeadlampConfig) resolveRequestContext(
	r *http.Request,
	clusterName string,
) (*http.Request, *kubeconfig.Context) {
	if mux.Vars(r)["clusterName"] == "" {
		// The legacy drain status route names its cluster in the query.
		kContext, err := c.KubeConfigStore.GetContext(clusterName)
		if err != nil {
			return r, nil
		}

		return r, kContext
	}

	contextKey, err := c.getContextKeyForRequest(r)
	if err != nil {
		return r, nil
	}

	contextKey, kContext, err := c.getContextWithWebSocketFallback(r, contextKey)
	if err != nil {
		return r, nil
	}

	resolved := resolvedClusterContext{key: contextKey, context: kContext}

	return r.WithContext(context.WithValue(r.Context(), resolvedClusterContextKey{}, resolved)), kContext
}

// requireUserAuthentication runs before cluster handlers and the response
// cache. Kubernetes validates the user's token and applies that user's RBAC.
func (c *HeadlampConfig) requireUserAuthentication(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pathTemplate, _ := mux.CurrentRoute(r).GetPathTemplate()

		clusterName := requestClusterName(r, pathTemplate)
		if clusterName == "" {
			next.ServeHTTP(w, r)
			return
		}

		if strings.HasSuffix(pathTemplate, "/clusters/{clusterName}/set-token") {
			next.ServeHTTP(w, r)
			return
		}

		r, kContext := c.resolveRequestContext(r, clusterName)
		if strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
			processWebSocketProtocolHeader(r)
		}

		c.normalizeClusterCredentials(r, clusterName, kContext)

		if kContext.RequiresUserAuthentication() && requestBearerToken(r) == "" {
			http.Error(w, errUserAuthRequired.Error(), http.StatusUnauthorized)
			return
		}

		next.ServeHTTP(w, r)
	})
}

func requestBearerToken(r *http.Request) string {
	authorization := r.Header.Get("Authorization")

	parts := strings.Fields(authorization)
	if len(parts) < 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}

	return auth.BearerTokenValue(authorization)
}

// normalizeClusterCredentials makes cache authorization and cluster handlers use
// the same selected credential, including auth-proxy and cookie authentication.
func (c *HeadlampConfig) normalizeClusterCredentials(r *http.Request, cluster string, k *kubeconfig.Context) {
	if !auth.PreserveSessionExpiry(r, cluster) && k != nil && k.Name != cluster {
		auth.PreserveSessionExpiry(r, k.Name)
	}

	if c.shouldUseUnsafeServiceAccountTokenForContext(k) {
		clearRequestAuthorization(r)
	} else {
		c.setNormalizedRequestToken(r, cluster, k)
	}

	clearConfiguredProxyTokenHeader(r, c.ProxyAuthTokenHeader)
	r.Header.Del("Cookie")
}

func (c *HeadlampConfig) setNormalizedRequestToken(
	r *http.Request,
	cluster string,
	k *kubeconfig.Context,
) {
	token := c.proxyAuthToken(r)
	proxyCredential := token != ""

	hasCookie := tokenFromCookie(r, cluster) != ""
	if k != nil && k.Name != cluster {
		hasCookie = hasCookie || tokenFromCookie(r, k.Name) != ""
	}

	cookieCredential := !proxyCredential &&
		hasCookie &&
		(strings.TrimSpace(r.Header.Get("Authorization")) == "" || auth.IsOIDCRefreshedRequest(r))
	headerCredential := proxyCredential ||
		(!cookieCredential && strings.TrimSpace(r.Header.Get("Authorization")) != "")

	// The refresh middleware sets Authorization while the request cookie
	// still holds the old token. Only use the cookie as a fallback.
	if token == "" {
		token = c.requestTokenForContext(r, cluster, k)
	}

	if token == "" {
		return
	}

	*r = *r.WithContext(context.WithValue(
		r.Context(),
		requestCredentialSourceKey{},
		map[bool]string{true: "cookie", false: "header"}[cookieCredential],
	))
	if headerCredential {
		auth.EnsureSessionExpiry(r, time.Duration(c.SessionTTL)*time.Second)
	}

	r.Header.Set("Authorization", "Bearer "+token)
}
