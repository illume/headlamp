/*
Copyright 2025 The Kubernetes Authors.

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

package telemetry

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	cfg "github.com/kubernetes-sigs/headlamp/backend/pkg/config"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
)

func preserveOtelGlobals(t *testing.T) {
	t.Helper()

	origTP := otel.GetTracerProvider()
	origMP := otel.GetMeterProvider()
	origProp := otel.GetTextMapPropagator()

	t.Cleanup(func() {
		otel.SetTracerProvider(origTP)
		otel.SetMeterProvider(origMP)
		otel.SetTextMapPropagator(origProp)
	})
}

func TestNewTelemetryWithTracingAndMetrics(t *testing.T) {
	t.Run("rejects nil required options", func(t *testing.T) {
		disabled := false
		enabled := true
		version := "1.0.0"

		tests := []struct {
			name   string
			config cfg.Config
			err    string
		}{
			{
				name: "service version",
				config: cfg.Config{
					ServiceName: "headlamp-test", TracingEnabled: &disabled, MetricsEnabled: &disabled,
				},
				err: "service version cannot be nil",
			},
			{
				name: "tracing enabled",
				config: cfg.Config{
					ServiceName: "headlamp-test", ServiceVersion: &version, MetricsEnabled: &disabled,
				},
				err: "tracing enabled cannot be nil",
			},
			{
				name: "metrics enabled",
				config: cfg.Config{
					ServiceName: "headlamp-test", ServiceVersion: &version, TracingEnabled: &disabled,
				},
				err: "metrics enabled cannot be nil",
			},
			{
				name: "sampling rate",
				config: cfg.Config{
					ServiceName: "headlamp-test", ServiceVersion: &version,
					TracingEnabled: &enabled, MetricsEnabled: &disabled,
				},
				err: "sampling rate cannot be nil when tracing is enabled",
			},
		}

		for _, test := range tests {
			t.Run(test.name, func(t *testing.T) {
				_, err := NewTelemetry(test.config)
				require.ErrorContains(t, err, test.err)
			})
		}
	})

	t.Run("enabled tracing stdout and metrics", func(t *testing.T) {
		preserveOtelGlobals(t)

		tr := true
		ver := "1.0.0"
		rate := 0.5
		useStdout := true

		tel, err := NewTelemetry(cfg.Config{
			ServiceName:        "headlamp-test",
			ServiceVersion:     &ver,
			TracingEnabled:     &tr,
			MetricsEnabled:     &tr,
			SamplingRate:       &rate,
			StdoutTraceEnabled: &useStdout,
		})
		require.NoError(t, err)
		require.NotNil(t, tel)
		require.NotNil(t, tel.tracerProvider)
		require.NotNil(t, tel.meterProvider)
		require.NoError(t, tel.Shutdown(context.Background()))
	})

	t.Run("createSampler edge rates", func(t *testing.T) {
		assert.NotNil(t, createSampler(1.0))
		assert.NotNil(t, createSampler(0.0))
		assert.NotNil(t, createSampler(0.25))
	})

	t.Run("NewTelemetry rejects empty service name and handles OTLP/Jaeger", func(t *testing.T) {
		preserveOtelGlobals(t)

		_, err := NewTelemetry(cfg.Config{})
		require.Error(t, err)

		tr := true
		fa := false
		ver := "1.0.0"
		rate := 1.0
		otlp := "http://127.0.0.1:4318"
		jaeger := "http://127.0.0.1:14268/api/traces"

		tel, err := NewTelemetry(cfg.Config{
			ServiceName:    "headlamp-otlp",
			ServiceVersion: &ver,
			TracingEnabled: &tr,
			MetricsEnabled: &fa,
			SamplingRate:   &rate,
			OTLPEndpoint:   &otlp,
			JaegerEndpoint: &jaeger,
			UseOTLPHTTP:    &tr,
		})
		require.NoError(t, err)
		require.NoError(t, tel.Shutdown(context.Background()))

		exp, errNoExp := createTracingExporter(cfg.Config{})
		require.NoError(t, errNoExp)
		assert.NotNil(t, exp)
	})
}

func TestResponseWriterUsesFirstStatus(t *testing.T) {
	recorder := httptest.NewRecorder()
	writer := newResponseWriter(recorder)

	writer.WriteHeader(http.StatusCreated)
	writer.WriteHeader(http.StatusInternalServerError)

	require.Equal(t, http.StatusCreated, recorder.Code)
	require.Equal(t, http.StatusCreated, writer.statusCode)
}

func TestResponseWriterWriteCommitsOKStatus(t *testing.T) {
	recorder := httptest.NewRecorder()
	writer := newResponseWriter(recorder)

	_, err := writer.Write([]byte("body"))
	require.NoError(t, err)
	writer.WriteHeader(http.StatusInternalServerError)

	require.Equal(t, http.StatusOK, recorder.Code)
	require.Equal(t, http.StatusOK, writer.statusCode)
}

func TestResponseWriterForwardsInformationalBeforeFinalStatus(t *testing.T) {
	recorder := &fuzzHeaderRecorder{header: make(http.Header)}
	writer := newResponseWriter(recorder)

	writer.WriteHeader(http.StatusEarlyHints)
	writer.WriteHeader(http.StatusCreated)
	writer.WriteHeader(http.StatusInternalServerError)

	require.Equal(t, []int{http.StatusEarlyHints, http.StatusCreated}, recorder.codes)
	require.Equal(t, http.StatusCreated, writer.statusCode)
}

func TestResponseWriterTreatsSwitchingProtocolsAsFinal(t *testing.T) {
	recorder := &fuzzHeaderRecorder{header: make(http.Header)}
	writer := newResponseWriter(recorder)

	writer.WriteHeader(http.StatusSwitchingProtocols)
	writer.WriteHeader(http.StatusInternalServerError)

	require.Equal(t, []int{http.StatusSwitchingProtocols}, recorder.codes)
	require.Equal(t, http.StatusSwitchingProtocols, writer.statusCode)
}

func TestRequestHandlerRecordingMethods(t *testing.T) {
	preserveOtelGlobals(t)

	tr := true
	ver := "1.0.0"
	rate := 1.0
	useStdout := true

	tel, err := NewTelemetry(cfg.Config{
		ServiceName:        "headlamp-rh",
		ServiceVersion:     &ver,
		TracingEnabled:     &tr,
		MetricsEnabled:     &tr,
		SamplingRate:       &rate,
		StdoutTraceEnabled: &useStdout,
	})
	require.NoError(t, err)

	defer func() { _ = tel.Shutdown(context.Background()) }()

	metrics, err := NewMetrics()
	require.NoError(t, err)

	rh := NewRequestHandler(tel, metrics)
	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/clusters/c1/pods", nil)

	ctx, span := CreateSpan(context.Background(), req, "test-tracer", "op")
	defer span.End()

	rh.RecordEvent(span, "ev-no-attrs")
	rh.RecordEvent(span, "ev-with-attrs", attribute.String("k", "v"))
	rh.RecordError(span, errors.New("boom"), "err-msg")
	rh.RecordDuration(ctx, time.Now().Add(-time.Millisecond), attribute.String("status", "ok"))
	rh.RecordErrorCount(ctx, attribute.String("err", "test"))
	rh.RecordClusterProxyRequestsCount(ctx, attribute.String("cluster", "c1"))
	rh.RecordRequestCount(ctx, req, attribute.String("route", "pods"))

	var nilRH *RequestHandler
	nilRH.RecordEvent(span, "noop")
	nilRH.RecordError(span, errors.New("noop"), "noop")
	nilRH.RecordDuration(ctx, time.Now())
	nilRH.RecordErrorCount(ctx)
	nilRH.RecordClusterProxyRequestsCount(ctx)
	nilRH.RecordRequestCount(ctx, req)
}

type fuzzHeaderRecorder struct {
	header http.Header
	codes  []int
}

func (r *fuzzHeaderRecorder) Header() http.Header {
	return r.header
}

func (r *fuzzHeaderRecorder) WriteHeader(code int) {
	r.codes = append(r.codes, code)
}

func (r *fuzzHeaderRecorder) Write(body []byte) (int, error) {
	return len(body), nil
}

func FuzzResponseWriterCommitsFirstStatus(f *testing.F) {
	f.Add([]byte{0, 0})
	f.Add([]byte{1})

	f.Fuzz(func(t *testing.T, operations []byte) {
		if len(operations) == 0 || len(operations) > 64 {
			t.Skip()
		}

		recorder := &fuzzHeaderRecorder{header: make(http.Header)}
		wrapper := newResponseWriter(recorder)

		for _, operation := range operations {
			switch operation % 3 {
			case 0:
				wrapper.WriteHeader(http.StatusEarlyHints)
			case 1:
				wrapper.WriteHeader(http.StatusCreated)
			default:
				wrapper.WriteHeader(http.StatusAccepted)
			}
		}

		firstFinalIndex := slices.IndexFunc(operations, func(operation byte) bool {
			return operation%3 != 0
		})
		if firstFinalIndex < 0 {
			if wrapper.statusCode != http.StatusOK || len(recorder.codes) != len(operations) {
				t.Fatalf("informational-only response recorded incorrectly: status %d, codes %v",
					wrapper.statusCode, recorder.codes)
			}
			return
		}

		want := http.StatusCreated
		if operations[firstFinalIndex]%3 != 1 {
			want = http.StatusAccepted
		}
		if recorder.codes[len(recorder.codes)-1] != want || wrapper.statusCode != want {
			t.Fatalf("first final status was %d/%d, want %d",
				recorder.codes[len(recorder.codes)-1], wrapper.statusCode, want)
		}
	})
}
