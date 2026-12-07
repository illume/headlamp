#!/usr/bin/env bash

# Copyright 2026 The Kubernetes Authors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CHART_DIR="${ROOT_DIR}/charts/headlamp"
CLUSTER_NAME="${CLUSTER_NAME:-headlamp-rbac-e2e}"
KIND_NODE_IMAGE="${KIND_NODE_IMAGE:-kindest/node:v1.32.0}"
NAMESPACE="${NAMESPACE:-headlamp-rbac-e2e}"
RELEASE="${RELEASE:-headlamp}"
KEEP_CLUSTER="${KEEP_CLUSTER:-false}"
port_forward_pid=""
cluster_created=false

assert_binding_absent() {
  local binding
  binding="$(kubectl get clusterrolebinding "${BINDING_NAME}" --ignore-not-found -o name)"
  [[ -z "${binding}" ]]
}

assert_cannot_get_secrets() {
  local result
  if result="$(kubectl auth can-i get secrets \
    --namespace="${NAMESPACE}" \
    --as="system:serviceaccount:${NAMESPACE}:${service_account}")"; then
    :
  fi
  [[ "${result}" == "no" ]]
}

cleanup() {
  if [[ -n "${port_forward_pid}" ]]; then
    kill "${port_forward_pid}" 2>/dev/null || true
  fi
  if [[ "${KEEP_CLUSTER}" != "true" && "${cluster_created}" == "true" ]]; then
    kind delete cluster --name "${CLUSTER_NAME}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

for command in curl helm kind kubectl; do
  command -v "${command}" >/dev/null || {
    echo "${command} is required" >&2
    exit 1
  }
done

kind create cluster --name "${CLUSTER_NAME}" --image "${KIND_NODE_IMAGE}"
cluster_created=true
kubectl config use-context "kind-${CLUSTER_NAME}" >/dev/null

kubectl create namespace "${NAMESPACE}"
BINDING_NAME="${BINDING_NAME:-$(
  helm template "${RELEASE}" "${CHART_DIR}" \
    --namespace "${NAMESPACE}" \
    --set clusterRoleBinding.create=true \
    ${E2E_HELM_SET_ARGS:-} |
    awk '/^kind: ClusterRoleBinding$/{found=1; next} found && /^  name: /{print $2; exit}'
)}"
if [[ -z "${BINDING_NAME}" ]]; then
  echo "Could not determine the chart-generated ClusterRoleBinding name" >&2
  exit 1
fi

helm install "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-}

service_account="$(
  kubectl get deployment \
    --namespace "${NAMESPACE}" \
    --selector "app.kubernetes.io/instance=${RELEASE}" \
    -o jsonpath='{.items[0].spec.template.spec.serviceAccountName}'
)"
kubectl get serviceaccount "${service_account}" --namespace "${NAMESPACE}" >/dev/null
assert_binding_absent

kubectl apply -f - <<EOF
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: ${BINDING_NAME}
  annotations:
    meta.helm.sh/release-name: ${RELEASE}
    meta.helm.sh/release-namespace: kube-system
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: cluster-admin
subjects:
  - kind: ServiceAccount
    name: headlamp
    namespace: kube-system
EOF

helm upgrade "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --reuse-values \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-}

[[ "$(kubectl get clusterrolebinding "${BINDING_NAME}" \
  -o jsonpath='{.roleRef.name}:{.subjects[0].name}:{.subjects[0].namespace}:{.metadata.annotations.meta\.helm\.sh/release-name}:{.metadata.annotations.meta\.helm\.sh/release-namespace}')" == \
  "cluster-admin:headlamp:kube-system:${RELEASE}:kube-system" ]]
kubectl delete clusterrolebinding "${BINDING_NAME}"
assert_binding_absent

kubectl create serviceaccount headlamp-reader --namespace "${NAMESPACE}"
cat <<EOF | kubectl apply -f -
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: pod-reader
  namespace: ${NAMESPACE}
rules:
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["get", "list"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: headlamp-reader
  namespace: ${NAMESPACE}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: pod-reader
subjects:
  - kind: ServiceAccount
    name: headlamp-reader
    namespace: ${NAMESPACE}
EOF

service_name="$(
  kubectl get service \
    --namespace "${NAMESPACE}" \
    --selector "app.kubernetes.io/instance=${RELEASE}" \
    -o jsonpath='{.items[0].metadata.name}'
)"
if [[ -z "${service_name}" ]]; then
  echo "Could not find the chart Service for release ${RELEASE}" >&2
  exit 1
fi

kubectl port-forward \
  --namespace "${NAMESPACE}" \
  service/"${service_name}" 18080:80 >/dev/null 2>&1 &
port_forward_pid=$!

for _ in $(seq 1 30); do
  if curl --fail --silent --output /dev/null http://127.0.0.1:18080/; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "${ready:-false}" != "true" ]]; then
  echo "Headlamp did not become reachable through the port-forward" >&2
  exit 1
fi

user_token="$(kubectl create token headlamp-reader --namespace "${NAMESPACE}" --duration=10m)"
auth_scheme="Bearer"
curl --fail --silent --max-time 30 \
  --header "Authorization: ${auth_scheme} ${user_token}" \
  "http://127.0.0.1:18080/clusters/main/api/v1/namespaces/${NAMESPACE}/pods" >/dev/null

forbidden_status="$(
  curl --silent --max-time 30 --output /dev/null --write-out '%{http_code}' \
    --header "Authorization: ${auth_scheme} ${user_token}" \
    "http://127.0.0.1:18080/clusters/main/api/v1/namespaces/${NAMESPACE}/secrets"
)"
[[ "${forbidden_status}" == "403" ]]

cat <<EOF | kubectl apply -f -
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: headlamp-scoped-reader
rules:
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["get", "list"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: unrelated-headlamp-test
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: view
subjects:
  - kind: ServiceAccount
    name: unrelated-headlamp-test
    namespace: ${NAMESPACE}
EOF

helm upgrade "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --reuse-values \
  --set clusterRoleBinding.create=true \
  --set clusterRoleBinding.clusterRoleName=headlamp-scoped-reader \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-}

[[ "$(kubectl get clusterrolebinding "${BINDING_NAME}" \
  -o jsonpath='{.roleRef.name}:{.subjects[0].name}:{.subjects[0].namespace}')" == \
  "headlamp-scoped-reader:${service_account}:${NAMESPACE}" ]]

kubectl auth can-i get pods \
  --namespace="${NAMESPACE}" \
  --as="system:serviceaccount:${NAMESPACE}:${service_account}" \
  --quiet
assert_cannot_get_secrets

helm upgrade "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --set clusterRoleBinding.create=false \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-}

assert_binding_absent

helm upgrade "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --reuse-values \
  --set clusterRoleBinding.create=true \
  --set clusterRoleBinding.clusterRoleName=headlamp-scoped-reader \
  --set clusterRoleBinding.annotations.review=preserved \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-}

[[ "$(kubectl get clusterrolebinding "${BINDING_NAME}" \
  -o jsonpath='{.roleRef.name}')" == "headlamp-scoped-reader" ]]

kubectl patch clusterrolebinding "${BINDING_NAME}" \
  --type=json \
  --patch='[{"op":"add","path":"/subjects/-","value":{"apiGroup":"rbac.authorization.k8s.io","kind":"User","name":"legacy-binding-user"}}]'

kubectl annotate clusterrolebinding "${BINDING_NAME}" \
  meta.helm.sh/release-name=another-release --overwrite
if upgrade_output=$(helm upgrade "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --reset-values \
  --set-json clusterRoleBinding.create=null \
  --set clusterRoleBinding.clusterRoleName=cluster-admin \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-} 2>&1); then
  echo "Automatic upgrade unexpectedly accepted a binding with mismatched ownership" >&2
  exit 1
fi
[[ "${upgrade_output}" == *"not owned by Helm release"* ]]
kubectl annotate clusterrolebinding "${BINDING_NAME}" \
  "meta.helm.sh/release-name=${RELEASE}" --overwrite

helm upgrade "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --reset-values \
  --set-json clusterRoleBinding.create=null \
  --set clusterRoleBinding.clusterRoleName=cluster-admin \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-}

[[ "$(kubectl get clusterrolebinding "${BINDING_NAME}" \
  -o jsonpath='{.roleRef.name}')" == "headlamp-scoped-reader" ]]
[[ "$(kubectl get clusterrolebinding "${BINDING_NAME}" \
  -o jsonpath='{.subjects[0].kind}:{.subjects[0].name}:{.subjects[0].namespace}:{.subjects[1].kind}:{.subjects[1].name}:{.metadata.annotations.review}')" == \
  "ServiceAccount:${service_account}:${NAMESPACE}:User:legacy-binding-user:preserved" ]]

helm upgrade "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --set clusterRoleBinding.create=false \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-}

assert_binding_absent
kubectl get serviceaccount "${service_account}" --namespace "${NAMESPACE}" >/dev/null
kubectl get clusterrole cluster-admin >/dev/null
kubectl get clusterrolebinding unrelated-headlamp-test >/dev/null

kubectl apply -f - <<EOF
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: ${BINDING_NAME}
  annotations:
    meta.helm.sh/release-name: other-release
    meta.helm.sh/release-namespace: other-namespace
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: view
subjects:
  - kind: ServiceAccount
    name: other-headlamp
    namespace: other-namespace
EOF

helm upgrade "${RELEASE}" "${CHART_DIR}" \
  --namespace "${NAMESPACE}" \
  --reset-values \
  --set-json clusterRoleBinding.create=null \
  --set-json 'probes.livenessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --set-json 'probes.readinessProbe.custom.exec.command=["nc","-z","127.0.0.1","4466"]' \
  --wait \
  --timeout 5m \
  ${E2E_HELM_SET_ARGS:-}

[[ "$(kubectl get clusterrolebinding "${BINDING_NAME}" \
  -o jsonpath='{.roleRef.name}:{.subjects[0].name}:{.metadata.annotations.meta\.helm\.sh/release-name}')" == \
  "view:other-headlamp:other-release" ]]

echo "Headlamp RBAC chart E2E tests passed"
