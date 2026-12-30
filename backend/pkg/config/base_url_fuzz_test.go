package config

import (
	"path"
	"testing"
)

func FuzzValidateCanonicalizesBaseURL(f *testing.F) {
	f.Add("/headlamp/")
	f.Add("/")
	f.Add("/headlamp//nested/")

	f.Fuzz(func(t *testing.T, baseURL string) {
		config := &Config{
			Port:               4466,
			LogLevel:           "info",
			SessionTTL:         1,
			CacheMaxClientsets: 1,
			BaseURL:            baseURL,
		}
		if err := config.Validate(); err != nil {
			return
		}

		if config.BaseURL != "" && config.BaseURL != path.Clean(config.BaseURL) {
			t.Fatalf("validated base URL was not idempotently normalized: %q", config.BaseURL)
		}
	})
}
