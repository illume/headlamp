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
	"sync"
	"time"

	"github.com/kubernetes-sigs/headlamp/backend/pkg/logger"
)

// Cache is an interface for a cache
// that can be used to store and retrieve values.
type Cache[T any] interface {
	Set(ctx context.Context, key string, value T) error
	UpdateIf(ctx context.Context, key string, value T, matches func(T) bool) error
	SetWithTTL(ctx context.Context, key string, value T, ttl time.Duration) error
	Delete(ctx context.Context, key string) error
	Get(ctx context.Context, key string) (T, error)
	GetAll(ctx context.Context, selectFunc Matcher) (map[string]T, error)
	UpdateTTL(ctx context.Context, key string, ttl time.Duration) error
	SetOnEvicted(f func(key string, value T))
	Close() error
}

// Matcher is a function that returns true if the key matches.
type Matcher func(key string) bool

var (
	ErrNotFound     = errors.New("key not found")
	cleanUpInterval = 10 * time.Second
)

type cacheValue[T any] struct {
	value     T
	expiresAt time.Time
	revision  *struct{ _ byte }
}
type cache[T any] struct {
	store           map[string]cacheValue[T]
	lock            sync.RWMutex
	cleanUpInterval time.Duration
	onEvicted       func(key string, value T)
	stop            chan struct{}
}

// New creates a new cache.
func New[T any]() Cache[T] {
	cache := &cache[T]{
		store:           make(map[string]cacheValue[T]),
		cleanUpInterval: cleanUpInterval,
		stop:            make(chan struct{}),
	}

	go cache.cleanUp()

	return cache
}

// Set stores a value in the cache.
func (c *cache[T]) Set(ctx context.Context, key string, value T) error {
	return c.SetWithTTL(ctx, key, value, 0)
}

// UpdateIf replaces a live entry only if it still matches the caller's expected value.
func (c *cache[T]) UpdateIf(ctx context.Context, key string, value T, matches func(T) bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	if matches == nil {
		return errors.New("cache update matcher is required")
	}

	c.lock.RLock()

	if err := ctx.Err(); err != nil {
		c.lock.RUnlock()
		return err
	}

	current, ok := c.store[key]
	if !ok || (!current.expiresAt.IsZero() && !current.expiresAt.After(time.Now())) {
		c.lock.RUnlock()
		return ErrNotFound
	}

	revision := current.revision
	currentValue := current.value
	c.lock.RUnlock()

	// Matchers are caller-provided. Do not invoke them while holding the cache
	// lock: they may legitimately inspect the same cache.
	if err := ctx.Err(); err != nil {
		return err
	}

	if !matches(currentValue) {
		return errors.New("cache entry changed")
	}

	c.lock.Lock()
	defer c.lock.Unlock()

	current, ok = c.store[key]
	if err := ctx.Err(); err != nil {
		return err
	}

	if !ok || (!current.expiresAt.IsZero() && !current.expiresAt.After(time.Now())) {
		return ErrNotFound
	}

	if current.revision != revision {
		return errors.New("cache entry changed")
	}

	// Setters and deletes replace the revision, so this is still a
	// compare-and-swap even when T itself is not comparable.
	current.value = value
	current.revision = &struct{ _ byte }{}
	c.store[key] = current

	return nil
}

// SetWithTTL stores a value in the cache with a TTL.
func (c *cache[T]) SetWithTTL(ctx context.Context, key string, value T, ttl time.Duration) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	c.lock.Lock()
	defer c.lock.Unlock()

	if err := ctx.Err(); err != nil {
		return err
	}

	expiresAt := time.Time{}
	if ttl != 0 {
		expiresAt = time.Now().Add(ttl)
	}

	c.store[key] = cacheValue[T]{
		value:     value,
		expiresAt: expiresAt,
		revision:  &struct{ _ byte }{},
	}

	return nil
}

// Delete removes a value from the cache.
func (c *cache[T]) Delete(ctx context.Context, key string) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	c.lock.Lock()
	defer c.lock.Unlock()

	if err := ctx.Err(); err != nil {
		return err
	}

	delete(c.store, key)

	return nil
}

// Get retrieves a value from the cache.
func (c *cache[T]) Get(ctx context.Context, key string) (T, error) {
	var zero T
	if err := ctx.Err(); err != nil {
		return zero, err
	}

	c.lock.RLock()
	defer c.lock.RUnlock()

	if err := ctx.Err(); err != nil {
		return zero, err
	}

	value, ok := c.store[key]
	if !ok {
		return zero, ErrNotFound
	}

	if value.expiresAt.IsZero() || value.expiresAt.After(time.Now()) {
		return value.value, nil
	}

	return zero, ErrNotFound
}

// GetAll retrieves all values from the cache.
func (c *cache[T]) GetAll(ctx context.Context, selectFunc Matcher) (map[string]T, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	c.lock.RLock()
	if err := ctx.Err(); err != nil {
		c.lock.RUnlock()
		return nil, err
	}

	values := make(map[string]T)
	now := time.Now()

	for key, value := range c.store {
		if value.expiresAt.IsZero() || value.expiresAt.After(now) {
			values[key] = value.value
		}
	}

	c.lock.RUnlock()

	for key := range values {
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		// Matchers are caller-provided and may update the same cache. Never
		// invoke them while holding a cache lock.
		if selectFunc != nil && !selectFunc(key) {
			delete(values, key)
		}
	}

	return values, nil
}

// cleanUp removes expired values from the cache.
func (c *cache[T]) cleanUp() {
	ticker := time.NewTicker(c.cleanUpInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			var (
				evictedKeys   []string
				evictedValues []T
			)

			now := time.Now()

			c.lock.Lock()
			for key, value := range c.store {
				if !value.expiresAt.IsZero() && value.expiresAt.Before(now) {
					evictedKeys = append(evictedKeys, key)
					evictedValues = append(evictedValues, value.value)

					delete(c.store, key)
				}
			}

			// Copy the callback under lock to avoid data race
			callback := c.onEvicted
			c.lock.Unlock()

			if callback != nil {
				for i, key := range evictedKeys {
					func() {
						defer func() {
							if r := recover(); r != nil {
								logger.Log(logger.LevelError, nil, r, "cache: onEvicted callback panicked")
							}
						}()

						callback(key, evictedValues[i])
					}()
				}
			}
		case <-c.stop:
			return
		}
	}
}

// SetOnEvicted sets a callback function to be called when an item is evicted.
func (c *cache[T]) SetOnEvicted(f func(key string, value T)) {
	c.lock.Lock()
	defer c.lock.Unlock()

	c.onEvicted = f
}

// UpdateTTL updates the TTL of a value in the cache.
// It returns ErrNotFound if the key is missing or already expired, matching Get.
// A ttl of 0 clears the expiry, matching SetWithTTL.
func (c *cache[T]) UpdateTTL(ctx context.Context, key string, ttl time.Duration) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	c.lock.Lock()
	defer c.lock.Unlock()

	if err := ctx.Err(); err != nil {
		return err
	}

	value, ok := c.store[key]
	if !ok {
		return ErrNotFound
	}

	// Expired entries stay in the map until cleanup; treat them as missing.
	if !value.expiresAt.IsZero() && !value.expiresAt.After(time.Now()) {
		return ErrNotFound
	}

	expiresAt := time.Time{}
	if ttl != 0 {
		expiresAt = time.Now().Add(ttl)
	}

	value.expiresAt = expiresAt
	c.store[key] = value

	return nil
}

// Close closes the cache and terminates the cleanup goroutine.
func (c *cache[T]) Close() error {
	c.lock.Lock()
	defer c.lock.Unlock()

	select {
	case <-c.stop:
		// already closed
	default:
		close(c.stop)
	}

	return nil
}
