import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up username and password. */
export const KEYS = { username: 'velo', password: 'velo-pass' };

/** The fields of the form body of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** A plain-text answer of 1s2u, with HTTP 200 unless `status` is given. */
export function answerOf(body: string, status = 200): TestHttpReply {
  return { status, headers: { 'content-type': 'text/html' }, body };
}

/** The id the fake gives the message to a number. */
export function idOf(number: string): string {
  return `760d54eb-3a82-405c-a7a7-${number.replace('+', '').padStart(12, '0')}`;
}

/** How 1s2u answers a message it takes. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return answerOf(`OK: ${idOf(formOf(request)['mno'] ?? '')}`);
}
