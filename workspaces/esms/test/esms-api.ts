import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and secret key. */
export const KEYS = {
  apiKey: 'velo-api-key',
  secretKey: 'velo-secret-key',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Readonly<Record<string, unknown>> {
  return JSON.parse(request?.text ?? '{}') as Readonly<Record<string, unknown>>;
}

/** How eSMS answers an accepted send: `CodeResult` 100 and the `SMSID`. */
export function sentOf(count: number): TestHttpReply {
  return codeOf('100', { SMSID: count.toString(16).padStart(31, '0') });
}

/** An answer of eSMS with a `CodeResult` (an error inside a 200 by default). */
export function codeOf(
  code: string,
  extra: Readonly<Record<string, unknown>> = { ErrorMessage: 'Error' },
  status = 200,
): TestHttpReply {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ CodeResult: code, CountRegenerate: 0, ...extra }),
  };
}

/** A plain answer with a status, no `CodeResult`. */
export function statusOf(status: number, body = 'error'): TestHttpReply {
  return { status, headers: { 'content-type': 'text/plain' }, body };
}
