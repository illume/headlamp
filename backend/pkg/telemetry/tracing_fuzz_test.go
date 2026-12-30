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

package telemetry //nolint:testpackage // Fuzz target exercises caller-owned attribute slices.

import (
	"context"
	"net/http"
	"net/url"
	"reflect"
	"testing"

	"go.opentelemetry.io/otel/attribute"
)

func FuzzCreateSpanPreservesAttributeBacking(f *testing.F) {
	f.Add("", "", "")
	f.Add("value", "GET", "/api")

	f.Fuzz(func(t *testing.T, value, method, path string) {
		backing := []attribute.KeyValue{
			attribute.String("initial", value),
			attribute.String("sentinel.1", value),
			attribute.String("sentinel.2", value),
		}
		attributes := backing[:1]
		original := append([]attribute.KeyValue(nil), backing...)
		request := &http.Request{Method: method, URL: &url.URL{Path: path}}

		_, span := CreateSpan(context.Background(), request, "headlamp-test", "operation", attributes...)
		span.End()

		if !reflect.DeepEqual(backing, original) {
			t.Fatalf("CreateSpan changed caller attribute backing from %v to %v", original, backing)
		}
	})
}
