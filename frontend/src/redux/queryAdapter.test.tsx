/*
 * Copyright 2025 The Kubernetes Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QueryClient,
  QueryClientProvider,
  RtkQueryObserver,
  useQueries,
  useQuery,
} from './queryAdapter';

describe('query adapter cache correctness', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('refetches invalidated data inside its stale window when remounted', async () => {
    const client = new QueryClient();
    const queryFn = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const queryKey = ['invalidated-identity'] as const;
    const first = renderHook(() => useQuery({ queryKey, queryFn, staleTime: 5 * 60 * 1000 }), {
      wrapper,
    });

    await waitFor(() => expect(first.result.current.data).toBe('old'));
    first.unmount();
    await client.invalidateQueries({ queryKey, refetchType: 'none' });

    const second = renderHook(() => useQuery({ queryKey, queryFn, staleTime: 5 * 60 * 1000 }), {
      wrapper,
    });
    await waitFor(() => expect(second.result.current.data).toBe('new'));

    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('starts callback polling after the initial result enables it', async () => {
    const client = new QueryClient();
    const queryFn = vi.fn().mockResolvedValue('incomplete');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(
      () =>
        useQueries({
          queries: [
            {
              queryKey: ['restricted-namespaces'],
              queryFn,
              refetchInterval: query => (query.state.data === undefined ? false : 10),
            },
          ],
        }),
      { wrapper }
    );

    await waitFor(() => expect(result.current[0].data).toBe('incomplete'));
    await waitFor(() => expect(queryFn.mock.calls.length).toBeGreaterThan(1), { timeout: 500 });
    unmount();
  });

  it('continues useQuery callback polling after the first result', async () => {
    const client = new QueryClient();
    const queryFn = vi.fn().mockResolvedValue('config');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(
      () =>
        useQuery({
          queryKey: ['cluster-fetch'],
          queryFn,
          refetchInterval: query => (query.state.status === 'error' ? false : 10),
        }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.data).toBe('config'));
    await waitFor(() => expect(queryFn.mock.calls.length).toBeGreaterThan(1), { timeout: 500 });
    unmount();
  });

  it('renders useQueries failures after the request settles', async () => {
    const client = new QueryClient();
    const error = new Error('request failed');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () =>
        useQueries({
          queries: [
            {
              queryKey: ['failed-request'],
              queryFn: async () => {
                throw error;
              },
              retry: false,
            },
          ],
          combine: results => ({
            error: results[0].error,
            isLoading: results[0].isLoading,
          }),
        }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.error).toBe(error));
    expect(result.current.isLoading).toBe(false);
  });

  it('does not reschedule garbage collection after clear aborts a request', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const pending = Promise.withResolvers<string>();
    const request = client.fetchQuery({
      queryKey: ['cleared-request'],
      queryFn: () => pending.promise,
      retry: false,
    });

    client.clear();
    await expect(request).rejects.toMatchObject({ name: 'CancelledError' });

    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears retry backoff timers when a request is cancelled', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const queryFn = vi.fn().mockRejectedValue(new Error('temporary'));
    const request = client
      .fetchQuery({ queryKey: ['cancelled-retry'], queryFn, retry: true })
      .catch(error => error);

    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    await client.cancelQueries({ queryKey: ['cancelled-retry'] });
    await request;
    await vi.advanceTimersByTimeAsync(2_000);

    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it('removes the Redux entry for manually populated queries', () => {
    const client = new QueryClient();
    client.setQueryData(['manual-data'], 'value');

    client.removeQueries({ queryKey: ['manual-data'], exact: true });

    const entries = Object.values(client.store.getState().queryApi.queries);
    expect(entries).toHaveLength(0);
  });

  it('honors retryOnMount=false for cached errors', async () => {
    const client = new QueryClient();
    const queryKey = ['failed-mount'];
    const queryFn = vi.fn().mockRejectedValue(new Error('failed'));
    client.setQueryData(queryKey, undefined);
    await client.fetchQuery({ queryKey, queryFn, retry: false }).catch(() => undefined);

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => useQuery({ queryKey, queryFn, retry: false, retryOnMount: false }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it('honors refetchOnMount=always for fresh data', async () => {
    const client = new QueryClient();
    const queryKey = ['fresh-mount'];
    const queryFn = vi.fn().mockResolvedValue('fresh');
    client.setQueryData(queryKey, 'cached');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    renderHook(
      () =>
        useQuery({
          queryKey,
          queryFn,
          staleTime: Number.POSITIVE_INFINITY,
          refetchOnMount: 'always',
        }),
      { wrapper }
    );

    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
  });

  it('refetches invalidated useQuery data on focus', async () => {
    const client = new QueryClient();
    const queryKey = ['invalidated-focus'];
    const queryFn = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () =>
        useQuery({
          queryKey,
          queryFn,
          staleTime: Number.POSITIVE_INFINITY,
          refetchOnWindowFocus: true,
        }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.data).toBe('old'));
    await client.invalidateQueries({ queryKey, refetchType: 'none' });

    window.dispatchEvent(new Event('focus'));

    await waitFor(() => expect(result.current.data).toBe('new'));
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('refetches invalidated useQueries data on focus', async () => {
    const client = new QueryClient();
    const queryKey = ['invalidated-many-focus'];
    const queryFn = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () =>
        useQueries({
          queries: [
            {
              queryKey,
              queryFn,
              staleTime: Number.POSITIVE_INFINITY,
              refetchOnWindowFocus: true,
            },
          ],
        }),
      { wrapper }
    );
    await waitFor(() => expect(result.current[0].data).toBe('old'));
    await client.invalidateQueries({ queryKey, refetchType: 'none' });

    window.dispatchEvent(new Event('focus'));

    await waitFor(() => expect(result.current[0].data).toBe('new'));
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('notifies mounted subscribers when clear removes data', async () => {
    const client = new QueryClient();
    client.setQueryData(['cleared'], 'value');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => useQuery({ queryKey: ['cleared'], queryFn: async () => 'value' }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.data).toBe('value'));

    client.clear();

    await waitFor(() => expect(result.current.data).toBeUndefined());
  });

  it('returns observer state from result refetch', async () => {
    const client = new QueryClient();
    const observer = new RtkQueryObserver(client, {
      queryKey: ['observer-refetch'],
      queryFn: async () => 42,
      retry: false,
    });

    const result = await observer.getCurrentResult().refetch();

    expect(result).toMatchObject({ data: 42, isSuccess: true });
  });
});
