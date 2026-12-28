import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key, which a form must encode, and its sender ID. */
export const KEYS = { apiKey: 'velo/key+4A7F', from: '8584' };

/** The fields of the form body of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** An answer of SendPK: a line of plain text, with HTTP 200 unless `status` is given. */
export function lineOf(line: string, status = 200, type = 'text/html'): TestHttpReply {
  return { status, headers: { 'content-type': `${type}; charset=UTF-8` }, body: line };
}

/** How SendPK answers: the balance, or the id of a message, here the last digits of its number. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return request.path === '/api/balance.php'
    ? lineOf('2500')
    : lineOf(`OK ID:29${(formOf(request)['mobile'] ?? '').slice(-4)}`);
}
