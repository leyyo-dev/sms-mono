import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = {
  apiKey: 'velo-tyntec-test-key',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/** How `POST /messaging/v1/sms` answers an accepted message: 200 and its `requestId`. */
export function sentOf(count: number): TestHttpReply {
  return {
    status: 200,
    body: { requestId: `e74db8d4-77ad-4671-8feb-${String(count).padStart(12, '0')}` },
  };
}

/** An error answer: a problem of RFC 7807, with a `type` when given. */
export function problemOf(status: number, title: string, type?: string): TestHttpReply {
  return {
    status,
    headers: { 'content-type': 'application/problem+json' },
    body: {
      ...(type === undefined ? {} : { type: `https://docs.tyntec.com/problems/${type}` }),
      title,
      status,
      detail: title,
    },
  };
}
