import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { useFakeApi, type FakeApi } from './fake-api.ts';

/** The account of the tests: a made-up API key and secret, and the brand of the messages. */
export const VERIFY_KEYS = {
  apiKey: 'velo1234',
  apiSecret: 'velo-secret',
  brand: 'Velo',
};

/** The `Authorization` header of `VERIFY_KEYS`. */
export const VERIFY_BASIC = `Basic ${Buffer.from('velo1234:velo-secret').toString('base64')}`;

/** How many wrong codes a request of the fake takes: "retried a maximum of three times". */
const MAX_WRONG = 3;

/** A request the fake keeps: the code it "sent" and the wrong codes so far. */
interface FakeRequest {
  readonly code: string;
  wrong: number;
}

/** A fake of Vonage's Verify API v2 on a local HTTP server. */
export interface FakeVerify {
  /** The server: its address, its requests, the answers to give next. */
  readonly api: FakeApi;
  /** The code of a request, as its owner would read it; `''` for an unknown or ended one. */
  readonly codeOf: (requestId: string) => string;
}

/**
 * A problem answer of the Verify API (`application/problem+json`): its status and the code in
 * the fragment of its `type`; without a code, a `type` without a fragment.
 */
export function problemOf(status: number, code?: string): TestHttpReply {
  return {
    status,
    body: {
      title: `Problem ${String(status)} (fake)`,
      type:
        code === undefined
          ? 'https://developer.vonage.com/en/api-errors'
          : `https://developer.vonage.com/en/api-errors/verify-v2#${code}`,
      detail: 'A problem of the fake.',
      instance: 'bf0ca0bf927b3b52e3cb03217e1a1ddf',
    },
  };
}

/**
 * Starts the fake: `POST /v2/verify` answers `202` and a `request_id` and keeps a code of
 * `code_length` digits (4 without one); `POST /v2/verify/{request_id}` answers `200` for that
 * code (and forgets the request), `400` for a wrong one, `410` for the third wrong one (and
 * forgets the request), `404` for a request it does not know.
 */
export function useFakeVerify(): FakeVerify {
  const kept = new Map<string, FakeRequest>();
  let count = 0;
  const answer = (request: TestHttpRequest): TestHttpReply => {
    if (request.method !== 'POST') {
      return problemOf(405);
    }
    if (request.path === '/v2/verify') {
      count++;
      const body = request.body as { code_length?: number } | undefined;
      const id = `c11236f4-00bf-4b89-84ba-${String(count).padStart(12, '0')}`;
      kept.set(id, { code: String(count).padStart(body?.code_length ?? 4, '9'), wrong: 0 });
      return { status: 202, body: { request_id: id } };
    }
    const id = decodeURIComponent(request.path.replace('/v2/verify/', ''));
    const found = kept.get(id);
    if (found === undefined) {
      return problemOf(404, 'request-not-found');
    }
    if ((request.body as { code?: unknown } | undefined)?.code === found.code) {
      kept.delete(id);
      return { status: 200, body: { request_id: id, status: 'completed' } };
    }
    found.wrong++;
    if (found.wrong >= MAX_WRONG) {
      kept.delete(id);
      return problemOf(410, 'expired');
    }
    return problemOf(400, 'invalid-code');
  };
  const api = useFakeApi(answer);
  return { api, codeOf: (id) => kept.get(id)?.code ?? '' };
}
