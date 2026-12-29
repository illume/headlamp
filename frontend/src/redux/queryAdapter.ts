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

import { configureStore } from '@reduxjs/toolkit';
import { skipToken } from '@reduxjs/toolkit/query/react';
import { isEqual } from 'lodash';
import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { queryApi } from './queryApi';

export { skipToken };

/** Stable cache identity, equivalent to a React Query `queryKey`. */
export type QueryKey = readonly unknown[];

/** Inputs supplied to a cache request function. */
export interface QueryFunctionContext {
  /** Signal cancelled when the query is removed, superseded, or no longer observed. */
  signal: AbortSignal;
}

type QueryFunction<T> = {
  bivarianceHack(context: QueryFunctionContext): T | Promise<T>;
}['bivarianceHack'];
type RetryFunction = {
  bivarianceHack(failureCount: number, error: any): boolean;
}['bivarianceHack'];

/** Normalized request retained by the query store. */
export interface QueryRequest<T = unknown> {
  /** Cache identity and invalidation prefix for this request. */
  queryKey: QueryKey;
  /** Loads the query value and receives the cancellation signal. */
  queryFn: QueryFunction<T>;
  /** Retry policy, attempt count, or custom retry decision. */
  retry?: boolean | number | RetryFunction;
  /** Milliseconds for which fulfilled data is considered fresh. */
  staleTime?: number;
  /** Milliseconds to retain an inactive query before garbage collection. */
  gcTime?: number;
  /** Compatibility field for consumers that select a network mode. */
  networkMode?: 'online' | 'always' | 'offlineFirst';
  /** Whether the request is currently eligible to run. */
  enabled?: boolean;
  /** Data used synchronously before the first request resolves. */
  initialData?: T | (() => T | undefined);
  /** Data exposed while the first request is pending. */
  placeholderData?: T;
}

const genericQueryApi = queryApi.injectEndpoints({
  endpoints: build => ({
    executeQuery: build.query<unknown, QueryRequest>({
      queryFn: async (request, { signal }) => {
        const maximumAttempts =
          request.retry === true ? 4 : typeof request.retry === 'number' ? request.retry + 1 : 4;
        let failureCount = 0;
        while (true) {
          signal.throwIfAborted();
          try {
            return { data: await request.queryFn({ signal }) };
          } catch (error) {
            const shouldRetry =
              request.retry !== false &&
              failureCount < maximumAttempts - 1 &&
              (typeof request.retry !== 'function' || request.retry(failureCount, error) === true);
            if (!shouldRetry) return { error };
            failureCount += 1;
            await new Promise((resolve, reject) => {
              const timer = setTimeout(resolve, Math.min(1000 * 2 ** failureCount, 30_000));
              signal.addEventListener(
                'abort',
                () => {
                  clearTimeout(timer);
                  reject(signal.reason);
                },
                { once: true }
              );
            });
          }
        }
      },
      serializeQueryArgs: ({ queryArgs }) => hashKey(queryArgs.queryKey),
    }),
  }),
});

type QueryStatus = 'pending' | 'error' | 'success';
type RefetchPolicy = {
  bivarianceHack(query: any): boolean | 'always';
}['bivarianceHack'];
type RefetchOption = boolean | 'always' | RefetchPolicy;
type RefetchInterval = {
  bivarianceHack(query: any): number | false | undefined;
}['bivarianceHack'];
type StaleTime = {
  bivarianceHack(query: any): number | 'static';
}['bivarianceHack'];
type EnabledOption = {
  bivarianceHack(query: any): boolean;
}['bivarianceHack'];

/** React-compatible result exposed by the adapter hooks and observers. */
export interface QueryResult<T = unknown, E = unknown> {
  /** Last fulfilled or placeholder value, if one exists. */
  data: T | undefined;
  /** Current request error, or `null` when there is no error. */
  error: any;
  /** Whether the current query state is failed. */
  isError: boolean;
  /** Whether a request is currently executing. */
  isFetching: boolean;
  /** Whether the first request is pending without data. */
  isLoading: boolean;
  /** Whether the query has not yet succeeded or failed. */
  isPending: boolean;
  /** Whether a fulfilled value is available. */
  isSuccess: boolean;
  /** Whether `data` came from initial or placeholder data rather than fulfillment. */
  isPlaceholderData: boolean;
  /** Simplified query lifecycle status. */
  status: QueryStatus;
  /** Epoch milliseconds for the latest fulfillment. */
  dataUpdatedAt: number;
  /** Forces a fresh request and returns the resulting query state. */
  refetch: () => Promise<QueryResult<T, E>>;
}

function initialRequestData<T>(request: QueryRequest<T>): T | undefined {
  if (typeof request.initialData === 'function') {
    return (request.initialData as () => T)();
  }
  return request.initialData;
}

function placeholderDataValue<T>(options: QueryOptions<T>): T | undefined {
  if (typeof options.placeholderData === 'function') {
    return (
      options.placeholderData as (
        previousData: T | undefined,
        previousQuery: unknown
      ) => T | undefined
    )(undefined, undefined);
  }
  return options.placeholderData;
}

function queryEnabled<T>(options: QueryOptions<T>): boolean {
  return typeof options.enabled === 'function'
    ? options.enabled({} as any) !== false
    : options.enabled !== false;
}

/**
 * Type-checks and returns query options without changing them.
 *
 * @param options - Query configuration to preserve.
 * @returns The same query configuration.
 */
export function queryOptions<T>(options: QueryOptions<T>): QueryOptions<T> {
  return options;
}

/* eslint-disable react-hooks/exhaustive-deps, react-hooks/use-memo -- Cache keys are the stable request identity. */

/** Options accepted by {@link useQuery}, {@link useQueries}, and {@link RtkQueryObserver}. */
export interface QueryOptions<T = unknown, E = unknown>
  extends Omit<QueryRequest<T>, 'enabled' | 'queryFn' | 'placeholderData' | 'staleTime'> {
  /** Request function, or `skipToken` to disable execution. */
  queryFn?: QueryRequest<T>['queryFn'] | typeof skipToken;
  /** Whether the query is enabled, or a React Query-compatible callback. */
  enabled?: boolean | EnabledOption;
  /** Placeholder data, or a React Query-compatible placeholder callback. */
  placeholderData?:
    | T
    | {
        bivarianceHack(previousData: T | undefined, previousQuery: any): T | undefined;
      }['bivarianceHack'];
  /** Milliseconds of freshness, `"static"`, or a React Query-compatible callback. */
  staleTime?: number | 'static' | StaleTime;
  /** Cache identity and invalidation prefix. */
  queryKey: QueryKey;
  /** Whether a failed query retries when an observer mounts. */
  retryOnMount?: boolean;
  /** Whether stale data refetches on mount, or always when set to `"always"`. */
  refetchOnMount?: RefetchOption;
  /** Whether stale data refetches on window focus, or always refetches. */
  refetchOnWindowFocus?: RefetchOption;
  /** Whether data refetches after reconnecting. */
  refetchOnReconnect?: RefetchOption;
  /** Whether interval polling continues while the document is hidden. */
  refetchIntervalInBackground?: boolean;
  /** Poll interval, or a function that derives an interval from the current result. */
  refetchInterval?: number | false | RefetchInterval;
  /** Milliseconds to retain an inactive query before collection. */
  gcTime?: number;
  /** Selects a derived view from fulfilled data. */
  select?: (data: T) => T;
  /** Type-only query error marker. */
  _errorType?: E;
}

function queryRequest<T>(options: QueryOptions<T>): QueryRequest<T> {
  const { queryKey, queryFn, retry, staleTime, gcTime, networkMode, initialData, placeholderData } =
    options;
  return {
    queryKey,
    queryFn:
      typeof queryFn === 'symbol' || queryFn === undefined ? async () => undefined as T : queryFn,
    retry,
    staleTime: typeof staleTime === 'function' ? 0 : staleTime === 'static' ? Infinity : staleTime,
    gcTime,
    networkMode,
    initialData,
    placeholderData:
      typeof placeholderData === 'function'
        ? (
            placeholderData as (
              previousData: T | undefined,
              previousQuery: unknown
            ) => T | undefined
          )(undefined, undefined)
        : placeholderData,
  };
}

function queryResult<T, E>(client: RtkQueryStore, options: QueryOptions<T>): QueryResult<T, E> {
  const state = client.getQueryState(options.queryKey);
  const fallback = initialRequestData(queryRequest(options));
  const placeholder = placeholderDataValue(options);
  const data = (state?.data as T | undefined) ?? fallback ?? placeholder;
  const error = (state?.error ?? null) as E | null;
  const isFetching =
    state?.fetchStatus === 'fetching' ||
    (state === undefined &&
      queryEnabled(options) &&
      typeof options.queryFn !== 'symbol' &&
      client.getObserverCount(options.queryKey) > 0);
  const isError = state?.status === 'error';
  const isSuccess = state?.status === 'success' || (data !== undefined && !isError);
  const refetch = async () => {
    try {
      await client.fetchQuery(options, true);
    } catch {
      // Query errors are retained in RTK Query state and exposed below.
    }
    return queryResult<T, E>(client, options);
  };
  return {
    data,
    error: error as any,
    isError,
    isFetching,
    isLoading: isFetching && data === undefined,
    isPending: !isSuccess && !isError,
    isSuccess,
    isPlaceholderData:
      state?.data === undefined &&
      (fallback !== undefined || options.placeholderData !== undefined),
    status: isError ? 'error' : isSuccess ? 'success' : 'pending',
    dataUpdatedAt: state?.dataUpdatedAt ?? 0,
    refetch,
  };
}

function shouldFetchOnMount(
  client: RtkQueryStore,
  options: QueryOptions<any>,
  state: ReturnType<RtkQueryStore['getQueryState']>
) {
  if (state?.fetchStatus === 'fetching') return false;
  const defaults = client.getDefaultOptions().queries as Record<string, unknown>;
  if (state?.status === 'error') {
    return (options.retryOnMount ?? defaults.retryOnMount) !== false;
  }
  if (state?.data === undefined) return true;
  const refetchOnMount = options.refetchOnMount ?? defaults.refetchOnMount;
  if (refetchOnMount === 'always') return true;
  if (refetchOnMount === false) return false;
  return (
    state.isInvalidated ||
    Date.now() - (state.dataUpdatedAt ?? 0) >= client.getDefaultStaleTime(options.staleTime)
  );
}

function defaultsRefetchOnMount(client: RtkQueryStore) {
  return (client.getDefaultOptions().queries as Record<string, unknown>).refetchOnMount as
    | boolean
    | 'always'
    | undefined;
}

function useClientVersion(client: RtkQueryStore) {
  return React.useSyncExternalStore(
    client.subscribeVersion,
    client.getQueryVersion,
    client.getQueryVersion
  );
}

/**
 * Reads one cached or network request with React-compatible state.
 *
 * @param options - Cache key, request function, and lifecycle policy.
 * @returns Current query data, state flags, error, and an explicit refetch.
 */
export function useQuery<T, E = unknown>(
  options: QueryOptions<T, E> & { initialData: T | (() => T) }
): QueryResult<T, E> & { data: T };
export function useQuery<T = unknown, E = unknown>(options: QueryOptions<T, E>): QueryResult<T, E>;
export function useQuery<T = unknown, E = unknown>(options: QueryOptions<T>): QueryResult<T, E> {
  const request = queryRequest(options);
  const requestKey = hashKey(options.queryKey);
  const stableRequest = useMemo(() => request, [requestKey]);
  const client = useRtkQueryStore();
  useClientVersion(client);
  const skipped = !queryEnabled(options) || typeof options.queryFn === 'symbol';
  useEffect(() => {
    const unregister = client.registerObserver({
      queryKey: options.queryKey,
      reset: () => {
        if (!skipped) {
          void client.fetchQuery(stableRequest).catch(() => undefined);
        }
      },
    });
    return () => {
      unregister();
      if (!skipped && client.getObserverCount(options.queryKey) === 0) {
        void client.cancelQueries({ queryKey: options.queryKey, exact: true }, true);
      }
      if (options.gcTime === 0) {
        queueMicrotask(() => {
          if (client.getObserverCount(options.queryKey) === 0) {
            client.removeQueries({ queryKey: options.queryKey, exact: true });
          }
        });
      }
    };
  }, [client, options.gcTime, requestKey, skipped, stableRequest]);
  useEffect(() => {
    const initialData = initialRequestData(stableRequest);
    if (initialData !== undefined && client.getQueryData(options.queryKey) === undefined) {
      client.setQueryData(options.queryKey, initialData);
    }
    client.rememberQuery(stableRequest);
    if (!skipped) {
      const state = client.getQueryState(options.queryKey);
      if (shouldFetchOnMount(client, options, state)) {
        const force = (options.refetchOnMount ?? defaultsRefetchOnMount(client)) === 'always';
        void client.fetchQuery(stableRequest, force).catch(() => undefined);
      }
    }
  }, [client, requestKey, skipped, stableRequest]);
  const result = queryResult<T, E>(client, options);
  const interval =
    typeof options.refetchInterval === 'function'
      ? options.refetchInterval({
          state: {
            status: result.status,
            data: result.data,
            error: result.error,
          },
        })
      : options.refetchInterval;
  useEffect(() => {
    if (skipped || !interval) return;
    const timer = setInterval(() => {
      if (
        options.refetchIntervalInBackground ||
        typeof document === 'undefined' ||
        document.visibilityState !== 'hidden'
      ) {
        void result.refetch();
      }
    }, interval);
    return () => clearInterval(timer);
  }, [interval, options.refetchIntervalInBackground, skipped, result.refetch]);
  useEffect(() => {
    if (
      skipped ||
      options.refetchOnWindowFocus === false ||
      (options.refetchOnWindowFocus === undefined &&
        (client.getDefaultOptions().queries.refetchOnWindowFocus as
          | boolean
          | 'always'
          | undefined) === false)
    ) {
      return;
    }
    const onFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const state = client.getQueryState(options.queryKey);
      const stale =
        state?.data === undefined ||
        state.isInvalidated ||
        Date.now() - (state.dataUpdatedAt ?? 0) >= client.getDefaultStaleTime(options.staleTime);
      if (options.refetchOnWindowFocus === 'always' || stale) {
        void result.refetch();
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('visibilitychange', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('visibilitychange', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [
    client,
    options.queryKey,
    options.refetchOnWindowFocus,
    options.staleTime,
    result.refetch,
    skipped,
  ]);
  if (options.select && result.data !== undefined) {
    return { ...result, data: options.select(result.data) as T };
  }
  return result;
}

/**
 * Reads a list of cached or network requests and optionally combines results.
 *
 * @param options - Query configurations and optional result combiner.
 * @returns Individual query results, or the combined value.
 */
export function useQueries<T>(options: {
  queries: QueryOptions<any>[];
  combine: (results: QueryResult<any>[]) => T;
}): T;
export function useQueries(options: { queries: QueryOptions<any>[] }): QueryResult<any>[];
export function useQueries<T = unknown>(
  options:
    | { queries: QueryOptions<any>[]; combine?: (results: QueryResult<any>[]) => T }
    | { queries: QueryOptions<any>[] }
): any {
  const { queries, combine } = options as {
    queries: QueryOptions<any>[];
    combine?: (results: QueryResult<any>[]) => T;
  };
  const client = useRtkQueryStore();
  useClientVersion(client);
  const requestSignature = queries
    .map(query => `${hashKey(query.queryKey)}:${queryEnabled(query)}`)
    .join('|');
  const requests = useMemo(() => queries.map(query => queryRequest(query)), [requestSignature]);
  useEffect(() => {
    queries.forEach((query, index) => {
      const initialData = initialRequestData(requests[index]);
      if (initialData !== undefined && client.getQueryData(query.queryKey) === undefined) {
        client.setQueryData(query.queryKey, initialData);
      }
      client.rememberQuery(requests[index]);
      if (
        queryEnabled(query) &&
        typeof query.queryFn !== 'symbol' &&
        client.getQueryState(query.queryKey)?.fetchStatus !== 'fetching'
      ) {
        const state = client.getQueryState(query.queryKey);
        if (shouldFetchOnMount(client, query, state)) {
          const force = (query.refetchOnMount ?? defaultsRefetchOnMount(client)) === 'always';
          void client.fetchQuery(requests[index], force).catch(() => undefined);
        }
      }
    });
    const subscriptions = queries.flatMap((query, index) => {
      client.rememberQuery(requests[index]);
      const unregister = client.registerObserver({
        queryKey: query.queryKey,
        reset: () => {
          if (queryEnabled(query)) {
            void client.fetchQuery(requests[index]).catch(() => undefined);
          }
        },
      });
      const cleanups = [
        () => {
          unregister();
          if (queryEnabled(query) && client.getObserverCount(query.queryKey) === 0) {
            void client.cancelQueries({ queryKey: query.queryKey, exact: true }, true);
          }
        },
      ];
      return cleanups;
    });
    return () => subscriptions.forEach(unsubscribe => unsubscribe());
  }, [client, requests]);

  const results = queries.map((query, index) => {
    const value = queryResult<any, any>(client, query);
    const select = queries[index]?.select;
    return select && value.data !== undefined ? { ...value, data: select(value.data) } : value;
  });
  const pollingIntervals = queries.map((query, index) =>
    typeof query.refetchInterval === 'function'
      ? query.refetchInterval({
          state: {
            status: results[index].status,
            data: results[index].data,
            error: results[index].error,
          },
        })
      : query.refetchInterval
  );
  const pollingSignature = pollingIntervals.map(interval => interval || 0).join(',');
  useEffect(() => {
    const timers = queries.flatMap((query, index) => {
      if (!queryEnabled(query)) return [];
      const getInterval = () =>
        typeof query.refetchInterval === 'function'
          ? query.refetchInterval({
              state: (() => {
                const result = queryResult(client, query);
                return {
                  status: result.status,
                  data: result.data,
                  error: result.error,
                };
              })(),
            })
          : query.refetchInterval;
      const initialInterval = Number(pollingSignature.split(',')[index]);
      if (!initialInterval) return [];
      const timer = setInterval(() => {
        if (
          !query.refetchIntervalInBackground &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'hidden'
        ) {
          return;
        }
        if (!getInterval() || client.getQueryState(query.queryKey)?.fetchStatus === 'fetching') {
          return;
        }
        void client.fetchQuery(queryRequest(query), true).catch(() => undefined);
      }, initialInterval);
      return [() => clearInterval(timer)];
    });
    return () => timers.forEach(clear => clear());
  }, [client, requests, pollingSignature]);
  useEffect(() => {
    const onFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      queries.forEach(query => {
        if (
          !queryEnabled(query) ||
          query.refetchOnWindowFocus === false ||
          (query.refetchOnWindowFocus === undefined &&
            (client.getDefaultOptions().queries.refetchOnWindowFocus as
              | boolean
              | 'always'
              | undefined) === false)
        ) {
          return;
        }
        const state = client.getQueryState(query.queryKey);
        const stale =
          state?.data === undefined ||
          state.isInvalidated ||
          Date.now() - (state.dataUpdatedAt ?? 0) >= client.getDefaultStaleTime(query.staleTime);
        if (query.refetchOnWindowFocus === 'always' || stale) {
          void client.fetchQuery(queryRequest(query), true).catch(() => undefined);
        }
      });
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('visibilitychange', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('visibilitychange', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [client, requestSignature, requests]);
  return combine ? combine(results) : results;
}

/* eslint-enable react-hooks/exhaustive-deps, react-hooks/use-memo */

/**
 * Produces a deterministic JSON cache key with sorted object fields.
 *
 * @param queryKey - Query identity to serialize.
 * @returns Stable serialized query identity.
 */
export function hashKey(queryKey: QueryKey): string {
  return JSON.stringify(queryKey, (_key, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map(key => [key, value[key]])
      );
    }
    return value;
  });
}

type QueryState = {
  queryKey: QueryKey;
  state: {
    data: unknown;
    status: QueryStatus;
    fetchStatus: 'idle' | 'fetching';
    isInvalidated: boolean;
    error?: unknown;
    dataUpdatedAt: number;
  };
  queryHash: string;
  getObserversCount: () => number;
};
type QueryCacheEntry<T = unknown> = Omit<QueryState, 'state'> & {
  state: QueryState['state'] & { data: T | undefined };
};

type Predicate = (query: { queryKey: QueryKey; state: QueryState['state'] }) => boolean;
type QueryFilters = {
  queryKey?: QueryKey;
  predicate?: Predicate;
  exact?: boolean;
  type?: string;
  refetchType?: string;
  cancelRefetch?: boolean;
  fetchStatus?: string;
};

const MAX_REMOVED_QUERY_KEYS = 1_000;

function withAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject({ name: 'CancelledError', message: 'CancelledError' });
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject({ name: 'CancelledError', message: 'CancelledError' });
    signal.addEventListener('abort', onAbort, { once: true });
    operation.then(
      value => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      error => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

function waitWithAbort(delay: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject({ name: 'CancelledError', message: 'CancelledError' });
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject({ name: 'CancelledError', message: 'CancelledError' });
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delay);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Redux-backed cache implementing the query operations used by Headlamp.
 *
 * The store retains React Query-compatible query-key semantics while storing
 * fulfilled, pending, and error state in the Redux `queryApi` slice.
 */
export class RtkQueryStore {
  protected readonly ownStore;
  private manualUpdates = new Set<string>();
  private queryObjects = new Map<string, QueryState>();
  private manualCache = new Map<
    string,
    { originalArgs: QueryRequest; data: unknown; fulfilledTimeStamp: number; status: 'fulfilled' }
  >();
  private removed = new Set<string>();
  private rememberedQueries = new Map<string, QueryRequest>();
  private manualErrors = new Map<string, unknown>();
  private pending = new Map<string, AbortController>();
  private manualPending = new Map<string, any>();
  private pendingExecutions = new Map<string, Promise<unknown>>();
  private gcTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private queryMutationVersions = new Map<string, number>();
  private observerSequence = 0;
  private explicitlyCancelled = new Set<string>();
  private suppressedFetches = new Array<readonly unknown[]>();
  private invalidated = new Set<string>();
  private observers = new Set<{
    queryKey: QueryKey;
    registeredAt?: number;
    reset: () => void;
  }>();
  private cacheListeners = new Set<(event: any) => void>();
  private synchronousCacheEvents = new Map<string, unknown>();
  private stateSnapshots = new Map<string, QueryState['state']>();
  private version = 0;
  private versionListeners = new Set<() => void>();
  private clearGeneration = 0;
  private readonly queryDefaults: Record<string, unknown>;

  /**
   * Creates an isolated query store.
   *
   * @param defaultOptions - Default retry, freshness, and focus policies.
   */
  constructor(defaultOptions?: { defaultOptions?: { queries?: Record<string, unknown> } }) {
    this.queryDefaults = defaultOptions?.defaultOptions?.queries ?? {};
    this.ownStore = configureStore({
      reducer: { [queryApi.reducerPath]: queryApi.reducer },
      middleware: getDefault =>
        getDefault({ serializableCheck: false, immutableCheck: false }).concat(queryApi.middleware),
    });
  }

  /** Redux store backing this cache. */
  get store(): any {
    return this.ownStore;
  }

  /** Returns the revision used to notify React subscribers. */
  getQueryVersion = () => {
    return this.version;
  };

  /**
   * Subscribes to cache revisions.
   *
   * @param listener - Called after query state may have changed.
   * @returns Unsubscribe function.
   */
  subscribeVersion = (listener: () => void) => {
    this.versionListeners.add(listener);
    return () => {
      this.versionListeners.delete(listener);
    };
  };

  private touchVersion() {
    this.version += 1;
    this.versionListeners.forEach(listener => listener());
  }

  /** Returns the default query options applied by this store. */
  getDefaultOptions() {
    return {
      queries: {
        staleTime: 0,
        refetchOnWindowFocus: false,
        retry: shouldRetryQuery,
        ...this.queryDefaults,
      },
    };
  }

  /**
   * Resolves a request's effective stale time.
   *
   * @param staleTime - Request-specific freshness duration.
   * @returns Effective freshness duration in milliseconds.
   */
  getDefaultStaleTime(staleTime?: number | 'static' | StaleTime) {
    const configured = staleTime ?? this.queryDefaults.staleTime;
    const value = typeof configured === 'function' ? configured({} as any) : configured;
    return value === 'static' ? Infinity : (value as number | undefined) ?? 0;
  }

  private entries() {
    const state = this.store.getState() as any;
    const byKey = new Map(
      (Object.values(state[queryApi.reducerPath].queries ?? {}) as any[]).map(entry => [
        hashKey(entry.originalArgs.queryKey),
        entry,
      ])
    );
    this.manualCache.forEach((entry, key) => {
      if (!byKey.has(key)) byKey.set(key, entry);
    });
    this.manualErrors.forEach((error, key) => {
      const request = this.rememberedQueries.get(key);
      if (request && !byKey.has(key)) {
        byKey.set(key, {
          status: 'rejected',
          endpointName: 'executeQuery',
          originalArgs: request,
          error,
          fulfilledTimeStamp: 0,
        });
      }
    });
    this.manualPending.forEach((entry, key) => byKey.set(key, entry));
    return [...byKey.entries()]
      .filter(([key, entry]) => !this.removed.has(key) || this.manualPending.get(key) === entry)
      .map(([, entry]) => entry);
  }

  private matching(queryKey?: QueryKey, predicate?: Predicate, exact = false) {
    const key = queryKey ? hashKey(queryKey) : undefined;
    return this.entries().filter(entry => {
      const currentKey = entry.originalArgs?.queryKey as QueryKey | undefined;
      if (!currentKey) return false;
      const state = this.stateFor(entry, currentKey);
      return (
        (!key ||
          (exact
            ? hashKey(currentKey) === key
            : currentKey
                .slice(0, queryKey!.length)
                .every((part, index) => hashKey([part]) === hashKey([queryKey![index]])))) &&
        (!predicate || predicate({ queryKey: currentKey, state }))
      );
    });
  }

  private stateFor(entry: any, queryKey = entry.originalArgs.queryKey as QueryKey) {
    return {
      data: entry.data,
      status: (entry.status === 'fulfilled'
        ? 'success'
        : entry.status === 'rejected'
        ? 'error'
        : 'pending') as QueryStatus,
      fetchStatus: entry.status === 'pending' ? ('fetching' as const) : ('idle' as const),
      error: entry.error,
      isInvalidated: this.invalidated.has(hashKey(queryKey)),
      dataUpdatedAt: entry.fulfilledTimeStamp ?? 0,
      queryKey,
    };
  }

  /** Returns a query-cache compatibility facade for existing observers. */
  getQueryCache() {
    return {
      find: <T>(filters: {
        queryKey: QueryKey;
        exact?: boolean;
        predicate?: Predicate;
      }): QueryCacheEntry<T> | undefined => {
        const entry = this.matching(filters.queryKey, filters.predicate, filters.exact)[0];
        if (!entry) return undefined;
        const query = this.getOrCreateQuery(entry.originalArgs.queryKey);
        query.state = {
          ...this.stateFor(entry),
          data: this.getQueryData<T>(entry.originalArgs.queryKey),
        };
        return query as QueryCacheEntry<T>;
      },
      findAll: (filters: QueryFilters = {}) =>
        this.matching(filters.queryKey, filters.predicate, filters.exact).map(entry => ({
          queryKey: entry.originalArgs.queryKey,
          queryHash: hashKey(entry.originalArgs.queryKey),
          state: this.stateFor(entry),
          getObserversCount: () => this.getObserverCount(entry.originalArgs.queryKey),
        })),
      subscribe: (listener: (event: any) => void) => {
        this.cacheListeners.add(listener);
        let previous = new Map(
          this.entries().map(entry => [hashKey(entry.originalArgs?.queryKey ?? []), entry])
        );
        const unsubscribe = this.store.subscribe(() => {
          const next = new Map(
            this.entries().map(entry => [hashKey(entry.originalArgs?.queryKey ?? []), entry])
          );
          for (const [queryHash, entry] of next) {
            const old = previous.get(queryHash);
            if (
              entry.status === 'fulfilled' &&
              (old?.status !== 'fulfilled' || old.fulfilledTimeStamp !== entry.fulfilledTimeStamp)
            ) {
              if (this.synchronousCacheEvents.get(queryHash) === entry.data) {
                continue;
              }
              listener({
                type: 'updated',
                query: this.getOrCreateQuery(entry.originalArgs.queryKey),
                queryHash,
                action: {
                  type: 'success',
                  data: entry.data,
                  manual: this.manualUpdates.delete(queryHash),
                },
              });
            }
          }
          previous = next;
        });
        return () => {
          this.cacheListeners.delete(listener);
          unsubscribe();
        };
      },
      build: (_client: RtkQueryStore, options: { queryKey: QueryKey }) =>
        this.getOrCreateQuery(options.queryKey),
    };
  }

  private getOrCreateQuery(queryKey: QueryKey) {
    const queryHash = hashKey(queryKey);
    let query = this.queryObjects.get(queryHash);
    if (!query) {
      query = {
        queryKey,
        queryHash,
        state: this.stateFor({ status: 'pending', originalArgs: { queryKey } }),
        getObserversCount: () => this.getObserverCount(queryKey),
      };
      this.queryObjects.set(queryHash, query);
    }
    const entry = this.matching(queryKey, undefined, true)[0];
    if (entry) query.state = this.stateFor(entry);
    return query;
  }

  /**
   * Adds a hash to an arbitrary option object.
   *
   * @param options - Query options containing a key.
   * @returns Options with a `queryHash` derived from the key.
   */
  defaultQueryOptions<T>(options: { queryKey: QueryKey }): T & { queryHash: string } {
    return { ...options, queryHash: hashKey(options.queryKey) } as unknown as T & {
      queryHash: string;
    };
  }

  /**
   * Reads the current state for one query key.
   *
   * @param queryKey - Cache identity to inspect.
   * @returns Current cache state, or `undefined` when absent.
   */
  getQueryState(queryKey: QueryKey) {
    const queryHash = hashKey(queryKey);
    const pending = this.manualPending.get(queryHash);
    if (pending) {
      return this.memoizeState(queryHash, {
        ...this.stateFor(pending, queryKey),
        data: this.getQueryData(queryKey),
      });
    }
    let state: QueryState['state'] | undefined;
    const manualError = this.manualErrors.get(hashKey(queryKey));
    if (manualError !== undefined) {
      state = {
        ...this.stateFor({ status: 'rejected', error: manualError, originalArgs: { queryKey } }),
        data: this.getQueryData(queryKey),
      };
      return this.memoizeState(queryHash, state);
    }
    const manual = this.manualCache.get(hashKey(queryKey));
    if (manual) state = this.stateFor(manual);
    const entry = this.matching(queryKey, undefined, true)[0];
    if (!state && entry) state = this.stateFor(entry);
    return state ? this.memoizeState(queryHash, state) : undefined;
  }

  private memoizeState(queryHash: string, state: QueryState['state']) {
    const previous = this.stateSnapshots.get(queryHash);
    if (
      previous &&
      previous.status === state.status &&
      previous.fetchStatus === state.fetchStatus &&
      previous.data === state.data &&
      previous.error === state.error &&
      previous.dataUpdatedAt === state.dataUpdatedAt &&
      previous.isInvalidated === state.isInvalidated
    ) {
      return previous;
    }
    this.stateSnapshots.set(queryHash, state);
    return state;
  }

  /**
   * Reads fulfilled data for one query key.
   *
   * @param queryKey - Cache identity to inspect.
   * @returns Fulfilled data, or `undefined` when absent.
   */
  getQueryData<T>(queryKey: QueryKey): T | undefined {
    const manual = this.manualCache.get(hashKey(queryKey));
    if (manual) return manual.data as T;
    return this.matching(queryKey, undefined, true)[0]?.data as T | undefined;
  }

  /**
   * Reads multiple query entries matching a key prefix.
   *
   * @param filters - Prefix used to select entries.
   * @returns Matching key/data pairs.
   */
  getQueriesData<T = unknown>(filters: { queryKey: QueryKey }) {
    return this.matching(filters.queryKey).map(
      entry =>
        [entry.originalArgs.queryKey, this.getQueryData<T>(entry.originalArgs.queryKey)] as const
    );
  }

  /**
   * Updates a query synchronously and fences older network completions.
   *
   * @param queryKey - Cache identity to update.
   * @param updater - Replacement data or updater receiving current data.
   * @param options - Optional timestamp and manual-update marker.
   * @returns The retained value, or the prior value when no update was applied.
   */
  setQueryData<T>(
    queryKey: QueryKey,
    updater: T | ((old: T | undefined) => T | undefined),
    options?: { updatedAt?: number; manual?: boolean }
  ) {
    const old = this.getQueryData<T>(queryKey);
    const updated = typeof updater === 'function' ? (updater as Function)(old) : updater;
    if (updated === undefined) return old;
    this.queryMutationVersions.set(hashKey(queryKey), this.getMutationVersion(queryKey) + 1);
    const next = old !== undefined && isEqual(old, updated) ? old : updated;
    const request: QueryRequest = {
      queryKey,
      queryFn: async () => next,
    };
    if (options?.manual !== false) this.manualUpdates.add(hashKey(queryKey));
    this.invalidated.delete(hashKey(queryKey));
    this.manualErrors.delete(hashKey(queryKey));
    this.manualCache.set(hashKey(queryKey), {
      originalArgs: request,
      data: next,
      fulfilledTimeStamp: options?.updatedAt ?? Date.now(),
      status: 'fulfilled',
    });
    this.touchVersion();
    this.removed.delete(hashKey(queryKey));
    const queryHash = hashKey(queryKey);
    this.synchronousCacheEvents.set(queryHash, next);
    this.store.dispatch(
      (genericQueryApi.internalActions as any).cacheEntriesUpserted([
        { endpointName: 'executeQuery', arg: request, value: next },
      ])
    );
    const event = {
      type: 'updated',
      query: this.getOrCreateQuery(queryKey),
      queryHash,
      action: {
        type: 'success',
        data: next,
        manual: options?.manual !== false,
      },
    };
    this.cacheListeners.forEach(listener => listener(event));
    this.scheduleGarbageCollection(queryKey);
    return next;
  }

  /**
   * Loads and caches a query, unless fresh data can satisfy it.
   *
   * @param options - Query request configuration.
   * @param force - Whether to bypass freshness checks.
   * @returns Fulfilled query data.
   */
  async fetchQuery<T>(options: QueryOptions<T>, force = false): Promise<T> {
    const request = queryRequest(options);
    const queryHash = hashKey(request.queryKey);
    const suppression = this.suppressedFetches.findIndex(prefix =>
      prefix.every((part, index) => hashKey([part]) === hashKey([request.queryKey[index]]))
    );
    if (suppression !== -1) {
      throw { name: 'CancelledError', message: 'CancelledError' };
    }
    this.rememberQuery(request);
    if (!force) {
      const state = this.getQueryState(request.queryKey);
      if (
        state?.data !== undefined &&
        state.status === 'success' &&
        !state.isInvalidated &&
        Date.now() - state.dataUpdatedAt < this.getDefaultStaleTime(request.staleTime)
      ) {
        return state.data as T;
      }
    }
    const existing = this.pendingExecutions.get(queryHash);
    if (existing) return existing as Promise<T>;
    const startingMutationVersion = this.getMutationVersion(request.queryKey);
    const startingObserverSequence = this.observerSequence;
    const clearGeneration = this.clearGeneration;
    const controller = new AbortController();
    const pending = {
      status: 'pending',
      endpointName: 'executeQuery',
      requestId: queryHash,
      originalArgs: request,
      data: this.getQueryData(request.queryKey),
      startedTimeStamp: Date.now(),
    };
    this.pending.set(queryHash, controller);
    this.manualPending.set(queryHash, pending);
    this.manualErrors.delete(queryHash);
    this.touchVersion();
    let execution: Promise<unknown> | undefined;
    try {
      execution = this.executeQueryRequest(request, controller);
      this.pendingExecutions.set(queryHash, execution);
      const result = await execution;
      if (controller.signal.aborted || this.manualPending.get(queryHash) !== pending) {
        throw { name: 'CancelledError', message: 'CancelledError' };
      }
      if (this.getMutationVersion(request.queryKey) !== startingMutationVersion) {
        const current = this.getQueryData<T>(request.queryKey);
        if (current !== undefined) return current;
        throw { name: 'CancelledError', message: 'CancelledError' };
      }
      this.setQueryData(request.queryKey, result, { manual: false });
      this.invalidated.delete(queryHash);
      return result as T;
    } catch (error) {
      if (
        (error as { name?: string })?.name === 'AbortError' ||
        (error as { name?: string })?.name === 'ConditionError'
      ) {
        throw { name: 'CancelledError', message: 'CancelledError' };
      }
      if ((error as { name?: string })?.name !== 'CancelledError') {
        this.manualErrors.set(queryHash, error);
        this.touchVersion();
      }
      throw error;
    } finally {
      if (this.pending.get(queryHash) === controller) this.pending.delete(queryHash);
      if (this.manualPending.get(queryHash) === pending) this.manualPending.delete(queryHash);
      if (this.pendingExecutions.get(queryHash) === execution) {
        this.pendingExecutions.delete(queryHash);
      }
      this.suppressedFetches = this.suppressedFetches.filter(
        prefix =>
          !prefix.every((part, index) => hashKey([part]) === hashKey([request.queryKey[index]]))
      );
      this.touchVersion();
      if (
        controller.signal.aborted &&
        !this.explicitlyCancelled.delete(queryHash) &&
        [...this.observers].some(
          observer =>
            hashKey(observer.queryKey) === queryHash &&
            (observer.registeredAt ?? 0) > startingObserverSequence
        )
      ) {
        for (const observer of this.observers) {
          if (
            hashKey(observer.queryKey) === queryHash &&
            (observer.registeredAt ?? 0) > startingObserverSequence
          ) {
            observer.reset();
          }
        }
      }
      if (!this.pending.has(queryHash) && !this.pendingExecutions.has(queryHash)) {
        this.removed.delete(queryHash);
      }
      if (this.clearGeneration === clearGeneration) {
        this.scheduleGarbageCollection(request.queryKey);
      }
    }
  }

  /** Refetches matching remembered requests. */
  async refetchQueries(filters: QueryFilters = {}) {
    const entries = this.matching(filters.queryKey, filters.predicate, filters.exact);
    const results = await Promise.allSettled(
      entries.map(entry =>
        this.fetchQuery(
          this.rememberedQueries.get(hashKey(entry.originalArgs.queryKey)) ?? entry.originalArgs,
          true
        )
      )
    );
    results.forEach((result, index) => {
      if (result.status === 'rejected' && (result.reason as any)?.name !== 'CancelledError') {
        this.manualErrors.set(hashKey(entries[index].originalArgs.queryKey), result.reason);
      }
    });
  }

  /**
   * Cancels matching in-flight requests.
   *
   * @param filters - Requests to cancel.
   * @param restartOnRemount - Allow a newly registered observer to restart the request.
   */
  async cancelQueries(filters: QueryFilters = {}, restartOnRemount = false) {
    this.matching(filters.queryKey, filters.predicate, filters.exact).forEach(entry => {
      const queryHash = hashKey(entry.originalArgs.queryKey);
      if (
        this.isFetchSuppressed(entry.originalArgs.queryKey) &&
        this.getObserverCount(entry.originalArgs.queryKey) > 0
      )
        return;
      if (!restartOnRemount) this.explicitlyCancelled.add(queryHash);
      this.pending.get(queryHash)?.abort();
    });
  }

  /** Removes matching cache entries and companion metadata. */
  removeQueries(filters: QueryFilters = {}) {
    const entries = this.matching(filters.queryKey, filters.predicate, filters.exact);
    entries
      .filter(
        entry =>
          filters.type !== 'inactive' || this.getObserverCount(entry.originalArgs.queryKey) === 0
      )
      .forEach(entry => {
        const hash = hashKey(entry.originalArgs.queryKey);
        if (this.isFetchSuppressed(entry.originalArgs.queryKey)) return;
        this.pending.get(hash)?.abort();
        this.pending.delete(hash);
        this.pendingExecutions.delete(hash);
        const cacheKey = Object.entries(
          (this.store.getState() as any)[queryApi.reducerPath].queries
        ).find(
          ([, value]: [string, any]) =>
            value?.originalArgs?.queryKey && hashKey(value.originalArgs.queryKey) === hash
        )?.[0];
        if (cacheKey) {
          this.store.dispatch(
            (queryApi.internalActions as any).removeQueryResult({ queryCacheKey: cacheKey })
          );
          this.invalidated.delete(hash);
        }
        this.manualPending.delete(hash);
        this.manualCache.delete(hash);
        this.rememberedQueries.delete(hash);
        this.manualUpdates.delete(hash);
        this.synchronousCacheEvents.delete(hash);
        clearTimeout(this.gcTimers.get(hash));
        this.gcTimers.delete(hash);
        this.queryObjects.delete(hash);
        this.stateSnapshots.delete(hash);
        this.queryMutationVersions.delete(hash);
        this.rememberRemovedQuery(hash);
        this.manualErrors.delete(hash);
        this.touchVersion();
      });
    if (filters.exact && filters.queryKey && entries.length === 0) {
      const hash = hashKey(filters.queryKey);
      clearTimeout(this.gcTimers.get(hash));
      this.gcTimers.delete(hash);
      this.manualPending.delete(hash);
      this.manualCache.delete(hash);
      this.rememberedQueries.delete(hash);
      this.manualErrors.delete(hash);
      this.manualUpdates.delete(hash);
      this.synchronousCacheEvents.delete(hash);
      this.queryObjects.delete(hash);
      this.stateSnapshots.delete(hash);
      this.queryMutationVersions.delete(hash);
      this.removed.delete(hash);
      this.touchVersion();
    }
  }

  /** Cancels, removes, and refetches matching active observer queries. */
  async resetQueries(filters: QueryFilters = {}) {
    void this.cancelQueries(filters);
    const resetObservers = [...this.observers].filter(
      observer =>
        this.getQueryState(observer.queryKey) !== undefined &&
        this.matchesFilters(observer.queryKey, filters)
    );
    this.removeQueries(filters);
    resetObservers.forEach(observer => observer.reset());
  }

  /** Marks matching queries stale and refetches active observers by policy. */
  async invalidateQueries(filters: QueryFilters = {}) {
    const entries = this.matching(filters.queryKey, filters.predicate, filters.exact);
    const knownKeys = new Set(entries.map(entry => hashKey(entry.originalArgs.queryKey)));
    const actualKeys = new Set(
      this.matching(filters.queryKey, undefined, filters.exact).map(entry =>
        hashKey(entry.originalArgs.queryKey)
      )
    );
    for (const observer of this.observers) {
      const hash = hashKey(observer.queryKey);
      if (
        !knownKeys.has(hash) &&
        !actualKeys.has(hash) &&
        this.matchesFilters(observer.queryKey, filters)
      ) {
        const request = this.rememberedQueries.get(hash);
        if (request) {
          entries.push({
            status: 'pending',
            endpointName: 'executeQuery',
            originalArgs: request,
          });
          knownKeys.add(hash);
        }
      }
    }
    entries.forEach(entry => this.invalidated.add(hashKey(entry.originalArgs.queryKey)));
    const activeEntries =
      filters.refetchType === 'none'
        ? []
        : entries.filter(
            entry =>
              [...this.observers].some(
                observer => hashKey(observer.queryKey) === hashKey(entry.originalArgs.queryKey)
              ) &&
              !this.isFetchSuppressed(entry.originalArgs.queryKey) &&
              (entry.status !== 'pending' ||
                this.pending.get(hashKey(entry.originalArgs.queryKey))?.signal.aborted === true ||
                filters.cancelRefetch !== false)
          );
    activeEntries.forEach(entry => {
      const hash = hashKey(entry.originalArgs.queryKey);
      this.pending.get(hash)?.abort();
      this.pendingExecutions.delete(hash);
      this.manualPending.delete(hash);
    });
    const results = await Promise.allSettled(
      activeEntries.map(entry =>
        this.fetchQuery(
          this.rememberedQueries.get(hashKey(entry.originalArgs.queryKey)) ?? entry.originalArgs,
          true
        )
      )
    );
    results.forEach((result, index) => {
      if (result.status === 'rejected' && (result.reason as any)?.name !== 'CancelledError') {
        const entry = activeEntries[index];
        if (entry) this.manualErrors.set(hashKey(entry.originalArgs.queryKey), result.reason);
      }
    });
  }

  /** Clears all query data, timers, subscriptions, errors, and companion metadata. */
  clear() {
    this.clearGeneration += 1;
    this.pending.forEach(controller => controller.abort());
    this.pending.clear();
    this.manualPending.clear();
    this.manualCache.clear();
    this.removed.clear();
    this.rememberedQueries.clear();
    this.manualErrors.clear();
    this.manualUpdates.clear();
    this.synchronousCacheEvents.clear();
    this.invalidated.clear();
    this.stateSnapshots.clear();
    this.suppressedFetches = [];
    this.pendingExecutions.clear();
    this.gcTimers.forEach(timer => clearTimeout(timer));
    this.gcTimers.clear();
    this.explicitlyCancelled.clear();
    this.queryMutationVersions.clear();
    this.queryObjects.clear();
    this.store.dispatch(queryApi.util.resetApiState());
    this.touchVersion();
  }

  private rememberRemovedQuery(hash: string) {
    this.removed.delete(hash);
    this.removed.add(hash);
    while (this.removed.size > MAX_REMOVED_QUERY_KEYS) {
      const oldest = this.removed.values().next().value as string | undefined;
      if (oldest === undefined) break;
      this.removed.delete(oldest);
    }
  }

  /** Returns the number of matching active fetches. */
  isFetching(filters?: { queryKey?: QueryKey }) {
    return this.matching(filters?.queryKey).filter(entry => entry.status === 'pending').length;
  }

  /**
   * Registers an active query observer.
   *
   * @param observer - Query key and invalidation callback.
   * @returns Unsubscribe function that also schedules garbage collection.
   */
  registerObserver(observer: { queryKey: QueryKey; reset: () => void }) {
    const registeredObserver = { ...observer, registeredAt: ++this.observerSequence };
    this.observers.add(registeredObserver);
    return () => {
      this.observers.delete(registeredObserver);
      this.scheduleGarbageCollection(observer.queryKey);
    };
  }

  private getMutationVersion(queryKey: QueryKey) {
    return this.queryMutationVersions.get(hashKey(queryKey)) ?? 0;
  }

  private scheduleGarbageCollection(queryKey: QueryKey) {
    if (this.getObserverCount(queryKey) > 0) return;
    const hash = hashKey(queryKey);
    clearTimeout(this.gcTimers.get(hash));
    const gcTime = this.rememberedQueries.get(hash)?.gcTime ?? 5 * 60_000;
    if (gcTime === Infinity) return;
    this.gcTimers.set(
      hash,
      setTimeout(() => {
        this.gcTimers.delete(hash);
        if (this.getObserverCount(queryKey) === 0) {
          this.removeQueries({ queryKey, exact: true });
        }
      }, Math.max(0, gcTime))
    );
  }

  /** Notifies cache listeners that an observer detached. */
  notifyObserverRemoved(queryKey: QueryKey) {
    const event = {
      type: 'observerRemoved',
      query: this.getOrCreateQuery(queryKey),
    };
    this.cacheListeners.forEach(listener => listener(event));
  }

  /** Retains the request function needed for later refetch and reset. */
  rememberQuery(request: QueryRequest) {
    this.rememberedQueries.set(hashKey(request.queryKey), request);
  }

  /** Returns the number of active observers for a query key. */
  getObserverCount(queryKey: QueryKey) {
    const key = hashKey(queryKey);
    return [...this.observers].filter(observer => hashKey(observer.queryKey) === key).length;
  }

  /** Suppresses the next matching fetch, used to preserve active pre-open work. */
  suppressNextFetch(prefix: QueryKey) {
    this.suppressedFetches.push(prefix);
  }

  /**
   * Clears direct RTK endpoint entries on an identity transition.
   *
   * @param cluster - Cluster boundary to clear; omit to clear every cluster.
   * @param includeUnknown - Clear arguments without an explicit cluster marker.
   */
  clearDirectIdentityQueries(cluster?: string, includeUnknown = false) {
    const state = this.store.getState() as any;
    const apiState = state[queryApi.reducerPath];
    Object.entries(apiState.queries ?? {}).forEach(([cacheKey, entry]: [string, any]) => {
      const args = entry.originalArgs;
      if (!args || args.queryKey) return;
      const hasCluster =
        typeof args.cluster === 'string' ||
        (Array.isArray(args.clusters) && args.clusters.length > 0);
      const includesCluster =
        cluster === undefined ||
        args.cluster === cluster ||
        (Array.isArray(args.clusters) && args.clusters.includes(cluster)) ||
        (!hasCluster && includeUnknown);
      if (!includesCluster) return;
      const endpointName = entry.endpointName as string;
      const hadSubscription = Object.keys(apiState.subscriptions?.[cacheKey] ?? {}).length > 0;
      this.store.dispatch(
        (queryApi.internalActions as any).removeQueryResult({ queryCacheKey: cacheKey })
      );
      const endpoint = (queryApi.endpoints as any)[endpointName];
      if (hadSubscription && endpoint?.initiate) {
        const refresh = this.store.dispatch(endpoint.initiate(args, { forceRefetch: true }));
        void refresh.then(
          () => refresh.unsubscribe(),
          () => refresh.unsubscribe()
        );
      }
    });
  }

  private isFetchSuppressed(queryKey: QueryKey) {
    return this.suppressedFetches.some(prefix =>
      prefix.every((part, index) => hashKey([part]) === hashKey([queryKey[index]]))
    );
  }

  private matchesFilters(queryKey: QueryKey, filters: QueryFilters) {
    if (filters.queryKey) {
      const prefix = filters.queryKey;
      if (filters.exact && hashKey(queryKey) !== hashKey(prefix)) return false;
      if (
        !filters.exact &&
        !prefix.every((part, index) => hashKey([part]) === hashKey([queryKey[index]]))
      )
        return false;
    }
    return (
      !filters.predicate ||
      filters.predicate({
        queryKey,
        state: this.stateFor({ status: 'rejected', originalArgs: { queryKey } }),
      })
    );
  }

  private async executeQueryRequest<T>(
    request: QueryRequest<T>,
    controller: AbortController
  ): Promise<T> {
    const retry =
      request.retry ?? (this.queryDefaults.retry as QueryRequest<T>['retry']) ?? shouldRetryQuery;
    let failureCount = 0;
    while (true) {
      try {
        return await withAbort(
          Promise.resolve(request.queryFn({ signal: controller.signal })),
          controller.signal
        );
      } catch (error) {
        if (controller.signal.aborted || (error as { name?: string })?.name === 'CancelledError') {
          throw error;
        }
        const shouldRetry =
          retry !== false &&
          (retry === true ||
            (typeof retry === 'number' && failureCount < retry) ||
            (typeof retry === 'function' && retry(failureCount, error)));
        if (!shouldRetry) throw error;
        failureCount += 1;
        await waitWithAbort(Math.min(1000 * 2 ** (failureCount - 1), 30_000), controller.signal);
      }
    }
  }
}

/** Compatibility API for plugins and tests to inspect online status. */
export const onlineManager = {
  /** Always returns true because request consumers handle connectivity errors. */
  isOnline: () => true,
  /** Retained as a no-op for React Query compatibility. */
  setOnline: (online: boolean) => void online,
};

/** Options accepted by {@link RtkQueryObserver}. */
export type RtkQueryObserverOptions<T = unknown, E = unknown> = QueryOptions<T, E>;

/**
 * Imperative observer for one query, compatible with the observer API used by
 * cluster preparation and tests.
 */
export class RtkQueryObserver<T = unknown, E = unknown, D = T, K = readonly unknown[], S = T> {
  private readonly typeHints?: [E, D, K, S];
  private client: RtkQueryStore;
  private listener?: (result: QueryResult<T>) => void;
  private unsubscribeStore?: () => void;
  private unregisterObserver?: () => void;
  /** Current observer configuration. */
  options: QueryOptions<T>;

  /**
   * Creates an observer without starting it.
   *
   * @param client - Query cache used by this observer.
   * @param options - Query request configuration.
   */
  constructor(client: RtkQueryStore, options: QueryOptions<T>) {
    this.client = client;
    this.options = options;
  }

  /**
   * Reconfigures a live observer and starts it when enablement or key changes.
   *
   * @param options - New query configuration.
   */
  setOptions(options: QueryOptions<T>) {
    const previous = this.options;
    this.options = options;
    if (!this.listener) return;
    const keyChanged = hashKey(previous.queryKey) !== hashKey(options.queryKey);
    const enabled = !queryEnabled(previous) && queryEnabled(options);
    if (keyChanged || enabled) {
      this.detach(previous);
      this.attach(this.listener);
    }
  }

  /** Forces the query and returns the resulting observer state. */
  refetch() {
    return this.client.fetchQuery(this.options, true).then(
      () => this.getCurrentResult(),
      () => this.getCurrentResult()
    );
  }

  /** Reads the observer's current synchronous result. */
  getCurrentResult(): QueryResult<T> {
    const data = this.client.getQueryData<T>(this.options.queryKey);
    const state = this.client.getQueryState(this.options.queryKey);
    const error = state?.error ?? null;
    return {
      data,
      error,
      isError: state?.status === 'error',
      isFetching: this.client.isFetching({ queryKey: this.options.queryKey }) > 0,
      isLoading: state?.fetchStatus === 'fetching' && data === undefined,
      isPending: state?.status !== 'error' && data === undefined,
      isSuccess: state?.status === 'success' && state.error === undefined,
      isPlaceholderData: false,
      status: state?.status ?? 'pending',
      dataUpdatedAt: state?.dataUpdatedAt ?? 0,
      refetch: () => this.refetch(),
    };
  }

  /**
   * Starts observing cache revisions.
   *
   * @param listener - Called whenever the result may have changed.
   * @returns Unsubscribe function.
   */
  subscribe(listener: (result: QueryResult<T>) => void) {
    this.listener = listener;
    this.attach(listener);
    return () => {
      this.listener = undefined;
      this.detach();
    };
  }

  private attach(listener: (result: QueryResult<T>) => void) {
    let promise: Promise<T> | undefined;
    this.client.rememberQuery(queryRequest(this.options));
    this.unsubscribeStore = this.client.subscribeVersion(() => {
      const result = this.getCurrentResult();
      listener(result);
    });
    this.unregisterObserver = this.client.registerObserver({
      queryKey: this.options.queryKey,
      reset: () => {
        void this.refetch().catch(() => undefined);
      },
    });
    const state = this.client.getQueryState(this.options.queryKey);
    if (queryEnabled(this.options) && shouldFetchOnMount(this.client, this.options, state)) {
      promise = this.refetch()
        .then(() => {
          listener(this.getCurrentResult());
          return this.client.getQueryData<T>(this.options.queryKey)!;
        })
        .catch(() => undefined as T);
    }
    void promise;
  }

  private detach(options = this.options) {
    this.unregisterObserver?.();
    this.unregisterObserver = undefined;
    this.unsubscribeStore?.();
    this.unsubscribeStore = undefined;
    this.client.notifyObserverRemoved(options.queryKey);
    if (options.gcTime === 0 && this.client.getObserverCount(options.queryKey) === 0) {
      void this.client.cancelQueries({ queryKey: options.queryKey, exact: true }, true);
      queueMicrotask(() => {
        if (this.client.getObserverCount(options.queryKey) === 0) {
          this.client.removeQueries({ queryKey: options.queryKey, exact: true });
        }
      });
    }
  }
}

const RtkQueryStoreContext = createContext<RtkQueryStore | null>(null);
const activeRtkQueryStores = new Set<RtkQueryStore>();

/**
 * Returns the query stores currently mounted through {@link RtkQueryProvider}.
 *
 * @returns A snapshot of active stores.
 */
export function getActiveRtkQueryStores(): RtkQueryStore[] {
  return [...activeRtkQueryStores];
}

/** Backward-compatible test name for {@link getActiveRtkQueryStores}. */
export { getActiveRtkQueryStores as getActiveQueryClients };

/**
 * Supplies an isolated RTK query store to descendants and registers it for
 * identity reset handling.
 *
 * @param props - Store and React children.
 * @returns Provider element for the supplied store.
 */
export function RtkQueryProvider({
  client,
  children,
}: React.PropsWithChildren<{ client: RtkQueryStore }>) {
  useEffect(() => {
    registerIdentityQueryStore?.(client);
    activeRtkQueryStores.add(client);
    return () => {
      activeRtkQueryStores.delete(client);
    };
  }, [client]);
  return React.createElement(RtkQueryStoreContext.Provider, { value: client }, children);
}

/** Returns the provider store, or the application-global store when unscoped. */
export function useRtkQueryStore() {
  const client = useContext(RtkQueryStoreContext);
  if (client) return client;
  return globalRtkQueryStore;
}

/**
 * Applies Headlamp's retry policy.
 *
 * @param failureCount - Number of failures before the current attempt.
 * @param error - Most recent request error.
 * @returns Whether another attempt should run.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  const status =
    error !== null &&
    typeof error === 'object' &&
    'status' in error &&
    typeof error.status === 'number'
      ? error.status
      : undefined;
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return false;
  }
  return failureCount < 3;
}

// Bound to the application store lazily to avoid a queryAdapter <-> store module cycle.
let applicationStore: any;
let registerIdentityQueryStore: ((store: RtkQueryStore) => void) | undefined;
/**
 * Binds provider-created stores to identity reset registration.
 *
 * @param register - Callback maintained by the identity cache module.
 */
export function bindIdentityQueryStoreRegistration(register: (store: RtkQueryStore) => void) {
  registerIdentityQueryStore = register;
}

/**
 * Binds the adapter's global instance to the application Redux store.
 *
 * @param store - Redux store containing the queryApi reducer and middleware.
 */
export function bindApplicationQueryStore(store: any) {
  applicationStore = store;
}

/** Application-scoped query store backed by Headlamp's Redux store. */
export /** Application-scoped query store backed by Headlamp's Redux store. */
class ApplicationRtkQueryStore extends RtkQueryStore {
  constructor() {
    super({
      defaultOptions: {
        queries: {
          staleTime: 3 * 60_000,
          refetchOnWindowFocus: false,
          retry: shouldRetryQuery,
        },
      },
    });
  }

  override get store(): any {
    return applicationStore ?? super.store;
  }
}

/** Global query store used by Headlamp consumers without an explicit provider. */
export const globalRtkQueryStore = new ApplicationRtkQueryStore();

/**
 * Test compatibility name for {@link RtkQueryStore}.
 *
 * Tests can retain the familiar `QueryClient` name while using the
 * Redux-backed implementation.
 */
export { RtkQueryStore as QueryClient };

/**
 * Test compatibility name for {@link RtkQueryProvider}.
 *
 * Tests can retain one provider wrapper while changing only the import source.
 */
export { RtkQueryProvider as QueryClientProvider };
