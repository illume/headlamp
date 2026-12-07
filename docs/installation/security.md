---
title: Security Requirements and Expectations
sidebar_label: Security
sidebar_position: 6
---

Headlamp is a Kubernetes web UI and desktop application that forwards user
credentials to Kubernetes API servers, optionally manages Helm releases and
kubeconfigs, and loads user-installed plugins. This page summarizes the security
requirements and operational expectations for deploying and running Headlamp.

For vulnerability reporting and supported versions, see the
[Security Policy](https://github.com/kubernetes-sigs/headlamp/blob/main/SECURITY.md).

## Deployment modes and network exposure

Headlamp has two primary deployment models with different trust boundaries:

- **In-cluster (`-in-cluster`):** Runs as a web service inside Kubernetes. Users
  authenticate per request with their own credentials (bearer token, OIDC, or
  an authenticating proxy). Keep `-enable-dynamic-clusters`,
  `-allow-kubeconfig-changes`, and `-enable-helm` disabled unless explicitly
  needed, and do not expose an unauthenticated instance to untrusted networks.
- **Desktop / local (`headlamp-server`):** Runs locally for a single user. The
  desktop app generates a random `HEADLAMP_BACKEND_TOKEN` on launch and passes
  it to the backend (`X-HEADLAMP_BACKEND-TOKEN` header or WebSocket subprotocol).
  When running `headlamp-server` standalone, bind to loopback
  (`-listen-addr=127.0.0.1`) and set `HEADLAMP_BACKEND_TOKEN` if protected
  cluster, plugin, Helm, or proxy routes could be reached by other local users
  or processes. See [Backend token protection](../development/backend.md#backend-token-protection).

## Optional in-cluster backend token protection

The Helm chart does not enable backend-token proxy mode. Operators can enable
the mode in a custom deployment after arranging a trusted same-pod proxy.
Headlamp then runs its protected backend on loopback and the public gateway on
the configured `-port`. The gateway overwrites client-supplied backend-token
headers and forwards HTTP and WebSocket requests.

The gateway injects the generated token only for connections whose source is
loopback. Configure the authenticating proxy or sidecar to connect to Headlamp
through `127.0.0.1`; direct Service traffic receives no internal credential and
is rejected by the protected listener. Normal user authentication and
Kubernetes RBAC remain separate controls. Restrict network access to the public
listener and do not expose the protected loopback port.

The browser and public frontend assets never receive this secret. The in-process
gateway removes all client-supplied `X-HEADLAMP_BACKEND-TOKEN` values and
private backend-token WebSocket protocols before injecting its own credentials.
Keep the Service and pod network restricted to traffic admitted by the
authenticating proxy; this token protection is not a replacement for those
controls.

Headlamp generates the in-cluster token from 32 cryptographically random bytes
at process startup. The token exists only in memory inside the Headlamp process:
it is never written to a Kubernetes Secret, environment, frontend asset,
bootstrap response, log, or authentication error. Each replica generates its
own value because its trusted gateway and protected listener are co-located;
the Service can route a request to any replica, and that replica injects the
matching value into its own loopback listener.

Headlamp rotates the process-local value automatically every 24 hours. It
retains the previous value for a one-minute grace period so a request already
forwarded by the gateway cannot fail during rotation, then rejects the previous
value. A process restart also produces an entirely new token. No chart or
operator task is required.

In in-cluster mode, even when backend-token protection is disabled,
cluster-management operations require a separately
authenticated Kubernetes user and an allowed `SelfSubjectAccessReview` for the
`update` verb on the synthetic `headlamp.k8s.io/cluster-management` resource.
Grant this permission only to identities that are trusted to change shared
Headlamp cluster configuration. Existing users without this permission can no
longer mutate shared cluster configuration. Operator-managed contexts cannot be
changed through these routes. Browser calls use cluster-scoped aliases so the
existing HttpOnly user cookie is selected without making it site-wide.
The gateway-injected backend token only proves that traffic crossed the trusted
gateway; it is not user identity. Keep the Service/Ingress restricted to
intended clients and preserve normal per-user Kubernetes authentication.
User-submitted dynamic kubeconfigs cannot configure exec or auth-provider
credential plugins, or references to backend-local token, client certificate,
or private key files.

This restriction applies to both persistent uploads and stateless kubeconfigs.
Upgrading breaks user-submitted kubeconfigs that rely on these local credential
sources; replace them with supported embedded credentials or per-user
bearer/OIDC authentication. Protect embedded credentials as secrets.
Operator-provided server-side kubeconfigs are not subject to this upload
restriction.

Protection covers backend API routes, including configuration, cluster API and
service proxying, Helm, port-forwarding, WebSockets, cluster management, and
authentication-management endpoints, plus plugin deletion. Root/static assets,
plugin listing and assets, metrics, and OIDC login/callback routes remain
available without this header. The chart's default health probe uses the public
root route, so it does not need the backend token.

Custom in-cluster deployments that do not enable `-backend-token-proxy` retain
the existing backend-token behavior when `HEADLAMP_BACKEND_TOKEN` is unset,
subject to the independent cluster-management and kubeconfig restrictions
above. Desktop keeps its existing per-launch token flow.

### Operation without the Helm chart

The backend does not require Helm, a Secret, or any operator-managed token for
the opt-in gateway. A custom Deployment can enable `-backend-token-proxy` and
Headlamp generates and rotates the private credential itself while keeping the
protected listener on loopback.

An explicitly configured `HEADLAMP_BACKEND_TOKEN` is retained for desktop and
custom compatibility; it is not rotated by Headlamp. In direct token mode, an
external proxy must strip client-supplied values and inject the configured
token.

## Authentication and RBAC

- **Per-user credentials:** Headlamp relies on Kubernetes
  [RBAC](https://kubernetes.io/docs/reference/access-authn-authz/rbac) to
  enforce authorization. Configure
  [OIDC](./in-cluster/oidc.md),
  user-supplied bearer tokens, or an
  [identity-aware proxy](./in-cluster/identity-aware-proxy.md) (`-proxy-auth`
  only behind a trusted proxy that strips and sets the configured headers).
  With `-proxy-auth`, identity headers only identify the user to the UI; when
  per-user Kubernetes authorization is required, the proxy must also forward a
  Kubernetes-accepted user token via `-proxy-auth-token-header` (default
  `X-Forwarded-Id-Token`), rather than relying on the pod's shared
  ServiceAccount.
- **Avoid shared service-account fallback:** Do not enable
  `-unsafe-use-service-account-token` in multi-user or untrusted environments;
  it disables per-user authentication and uses the pod's service account token
  for all users.
- **Least-privilege service account:** When running in-cluster, grant the
  Headlamp pod's own ServiceAccount only the permissions required for its
  configured features (for example, `SelfSubjectReview` / discovery or
  cluster-inventory access if enabled). Note that the Helm chart binds the
  pod's ServiceAccount to `cluster-admin` by default
  (`clusterRoleBinding.clusterRoleName`); replace it with a reviewed
  least-privilege role before production use.

## Transport security (TLS)

- **Always use HTTPS in-cluster:** Terminate TLS at your Ingress/Gateway or
  directly at the Headlamp backend using `-tls-cert-path` / `-tls-key-path`
  (`HEADLAMP_CONFIG_TLS_CERT_PATH` / `HEADLAMP_CONFIG_TLS_KEY_PATH`). See
  [TLS and TLS pass through](./in-cluster/tls.md).
- **Verify upstream certificates:** Never enable `-insecure-ssl`,
  `-oidc-skip-tls-verify`, or `-oidc-api-proxy-skip-tls-verify` in production
  deployments.

## External proxies, Helm, and iframe embedding

- **External proxy allowlist (`-proxy-urls`):** Keep `-proxy-urls` unset or
  restricted to narrow, explicitly trusted external URL patterns (such as
  `https://artifacthub.io/*` if needed). Because this setting controls
  server-side fetches, never use catch-all patterns or patterns that can reach
  loopback, link-local/metadata, or cluster-internal services.
- **Helm repositories and charts:** When `-enable-helm` is enabled, Headlamp
  restricts repository URLs to `http://` and `https://` and install/upgrade
  requests to `<repository>/<chart>` from registered repositories, but does not
  constrain which HTTP(S) repository URLs (including internal/localhost targets)
  can be registered, accepts `insecureSkipTLSverify`, and allows a registered
  repository's index to reference arbitrary chart URLs. Register only trusted
  HTTPS repositories, keep repository TLS verification enabled, and review
  charts before installing or upgrading.
- **Backstage / iframe embedding (`-backstage-origin`):** By default, Headlamp
  rejects Backstage `window.postMessage` events and does not broadcast
  `HEADLAMP_READY`. Set `-backstage-origin` / `HEADLAMP_CONFIG_BACKSTAGE_ORIGIN`
  (or build-time `REACT_APP_BACKSTAGE_ORIGIN`) to an explicit comma-separated
  list of trusted `http://` or `https://` origins only when embedding Headlamp
  in Backstage.

## Plugins and release verification

- **Plugin trust:** Frontend plugins run in the Headlamp browser/Electron
  origin with access to the user's session and UI capabilities. Only install or
  mount plugins from trusted sources, and keep `-watch-plugins-changes` disabled
  in production in-cluster deployments. See the
  [Plugin development guide](../development/plugins/index.md).
- **Verify releases:** Verify container images, desktop installers, and Helm
  charts using their published signatures and SLSA provenance as described in
  [Verifying Releases](./verify-releases.md).
