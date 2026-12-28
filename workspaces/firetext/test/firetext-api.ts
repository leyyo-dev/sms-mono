import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = { apiKey: 'velo-api-key' };

/** The fields of the form body of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** A plain-text answer of FireText: `<status no>:<credits> <description>`. */
export function answerOf(code: number, text = 'fake', credits = 0, status = 200): TestHttpReply {
  return {
    status,
    headers: { 'content-type': 'text/html; charset=UTF-8' },
    body: `${String(code)}:${String(credits)} ${text}`,
  };
}

/** How FireText answers a queued message: its status and its id in `X-Message`. */
export function sentOf(count: number): TestHttpReply {
  return {
    status: 200,
    headers: { 'content-type': 'text/html; charset=UTF-8', 'X-Message': String(1652210 + count) },
    body: '0:1 SMS successfully queued',
  };
}
