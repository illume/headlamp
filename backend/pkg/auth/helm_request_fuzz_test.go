package auth

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/kubernetes-sigs/headlamp/backend/pkg/kubeconfig"
	"k8s.io/client-go/tools/clientcmd/api"
)

func FuzzApplyHelmRequestTokenRejectsAmbiguousAuthorization(f *testing.F) {
	f.Add("", "")

	f.Fuzz(func(t *testing.T, first, second string) {
		request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/", nil)
		request.Header["Authorization"] = []string{first, second}
		context := &kubeconfig.Context{AuthInfo: &api.AuthInfo{Token: "stored"}}

		err := ApplyHelmRequestTokenToContext(request, "cluster", context)
		if !errors.Is(err, ErrInvalidAuthorization) {
			t.Fatalf("accepted ambiguous Authorization values %q and %q: %v", first, second, err)
		}
		if context.AuthInfo == nil || context.AuthInfo.Token != "stored" {
			t.Fatal("ambiguous Authorization mutated the stored connection")
		}
	})
}
