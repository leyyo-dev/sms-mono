import { afterEach } from 'vitest';
import { provider } from '@leyyo/core';
import { FetchProvider } from '@leyyo/http-fetch';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { vitestKit } from '@leyyo/test/vitest';

/** How the fake API answers a request: a reply, or `hang` to never answer. */
export type FakeAnswer = TestHttpReply | 'hang';

/**
 * A fake of the provider's API on a local HTTP server, started once for the file, and the fetch
 * provider of `HttpClient` that reaches it. Every test file of the driver uses one.
 */
export interface FakeApi {
  /** The base URL of the server. */
  readonly url: () => string;
  /** The requests so far. */
  readonly requests: () => readonly TestHttpRequest[];
  /** The answers to give next, in order, but for the token asked again after a 401; `answer` after them. */
  readonly next: FakeAnswer[];
  /** How many requests other than a `GET` got `answer` (deliveries). */
  delivered: number;
}

/** Starts the fake API; `answer` answers what `next` does not. */
export function useFakeApi(answer: (request: TestHttpRequest) => TestHttpReply): FakeApi {
  const api: FakeApi = {
    url: () => server().url,
    requests: () => server().requests,
    next: [],
    delivered: 0,
  };
  let hasRefused = false;
  afterEach(() => {
    hasRefused = false;
  });
  const server = vitestKit.useHttpServer(async (request) => {
    if (hasRefused && request.path.endsWith('/token')) {
      hasRefused = false;
      return answer(request);
    }
    const next = api.next.shift();
    if (next === 'hang') {
      // Answers only when the server closes; the client gives up before.
      await new Promise<void>(() => undefined);
      return undefined;
    }
    if (next !== undefined) {
      hasRefused = next.status === 401;
      return next;
    }
    if (request.method !== 'GET') {
      api.delivered++;
    }
    return answer(request);
  });
  return api;
}

/** Attaches the fetch provider of `HttpClient` unless it is there. */
export function attachFetch(): void {
  if (provider.find(FetchProvider) === undefined) {
    FetchProvider.create().client({ timeoutMs: 5000 }).attach();
  }
}
