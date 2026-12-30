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

package cache

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestCacheEvictionPanicRecovery(t *testing.T) {
	c := &cache[string]{
		store:           make(map[string]cacheValue[string]),
		cleanUpInterval: 10 * time.Millisecond,
		stop:            make(chan struct{}),
	}
	defer close(c.stop)

	go c.cleanUp()

	calledFirstTime := make(chan struct{})

	c.SetOnEvicted(func(key string, value string) {
		close(calledFirstTime)
		panic("simulated eviction callback panic")
	})

	_ = c.SetWithTTL(context.Background(), "panic-key", "val", 5*time.Millisecond)

	select {
	case <-calledFirstTime:
		// Success! The callback panicked and was successfully recovered.
	case <-time.After(500 * time.Millisecond):
		t.Fatal("onEvicted callback should have been called")
	}

	// Set another key to verify that the cache cleanup goroutine is still alive and functioning.
	calledSecondTime := make(chan struct{})

	c.SetOnEvicted(func(key string, value string) {
		close(calledSecondTime)
	})

	_ = c.SetWithTTL(context.Background(), "normal-key", "val2", 5*time.Millisecond)

	select {
	case <-calledSecondTime:
		// Success! The goroutine survived the panic and processed the second eviction.
	case <-time.After(500 * time.Millisecond):
		t.Fatal("cleanup goroutine died or stopped processing evictions after panic")
	}
}

func FuzzUpdateIfMatcherCanInspectCache(f *testing.F) {
	f.Add("key", "value")
	f.Add("", "")

	f.Fuzz(func(t *testing.T, key, value string) {
		if len(key) > 256 || len(value) > 1024 {
			t.Skip()
		}

		c := New[string]()
		if err := c.Set(t.Context(), key, value); err != nil {
			t.Fatal(err)
		}

		done := make(chan error, 1)
		go func() {
			done <- c.UpdateIf(t.Context(), key, value+"-updated", func(expected string) bool {
				actual, err := c.Get(t.Context(), key)
				return err == nil && actual == expected
			})
		}()

		select {
		case err := <-done:
			_ = c.Close()
			if err != nil {
				t.Fatalf("UpdateIf matcher inspecting cache failed: %v", err)
			}
		case <-time.After(500 * time.Millisecond):
			t.Fatal("UpdateIf matcher deadlocked while inspecting the cache")
		}
	})
}

func FuzzGetAllMatcherCanUpdateCache(f *testing.F) {
	f.Add("")
	f.Add("key")

	f.Fuzz(func(t *testing.T, key string) {
		if len(key) > 256 {
			t.Skip()
		}

		c := New[string]()
		if err := c.Set(t.Context(), key, "value"); err != nil {
			t.Fatal(err)
		}

		done := make(chan error, 1)
		go func() {
			_, err := c.GetAll(t.Context(), func(string) bool {
				return c.Set(t.Context(), key+"-matcher", "updated") == nil
			})
			done <- err
		}()

		select {
		case err := <-done:
			_ = c.Close()
			if err != nil {
				t.Fatalf("GetAll matcher updating cache failed: %v", err)
			}
		case <-time.After(500 * time.Millisecond):
			t.Fatal("GetAll matcher deadlocked while updating the cache")
		}
	})
}

func FuzzCacheHonorsCanceledContext(f *testing.F) {
	f.Add("", "")

	f.Fuzz(func(t *testing.T, key, value string) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()

		c := &cache[string]{
			store: map[string]cacheValue[string]{
				key: {value: value},
			},
		}

		operations := []func() error{
			func() error { return c.Set(ctx, key, value) },
			func() error { return c.SetWithTTL(ctx, key, value, time.Minute) },
			func() error { return c.UpdateIf(ctx, key, value, func(string) bool { return true }) },
			func() error { return c.Delete(ctx, key) },
			func() error {
				_, err := c.Get(ctx, key)
				return err
			},
			func() error {
				_, err := c.GetAll(ctx, nil)
				return err
			},
			func() error { return c.UpdateTTL(ctx, key, time.Minute) },
		}

		for _, operation := range operations {
			if err := operation(); !errors.Is(err, context.Canceled) {
				t.Fatalf("operation with canceled context returned %v, want %v", err, context.Canceled)
			}
		}

		if got := c.store[key].value; got != value {
			t.Fatalf("canceled operations changed stored value to %q, want %q", got, value)
		}
	})
}
