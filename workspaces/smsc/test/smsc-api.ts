import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = { apiKey: 'velo-api-key' };

/** The fields of the form body of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** An error answer of SMSC (`fmt=3`), with HTTP 200 unless `status` is given. */
export function errorOf(code: number, status = 200): TestHttpReply {
  return { status, body: { error: 'fake', error_code: code } };
}

/** The entry of a number that was taken: its operator and price. */
export function takenOf(phone: string): Record<string, string> {
  return { phone, mccmnc: '25501', cost: '0.45' };
}

/** The entry of a number that was not: a status and an error code. */
export function refusedOf(phone: string, error: string, status = '20'): Record<string, string> {
  return { phone, mccmnc: '', status, error };
}

/** The answer of a request that was taken, with the entries of its numbers (`op=1`). */
export function answerOf(phones: readonly object[], cnt = phones.length): TestHttpReply {
  return { status: 200, body: { id: 1234, cnt, phones } };
}

/** How SMSC answers a message it takes for every number, the numbers without `+`. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  const phones = (formOf(request)['phones'] ?? '').split(',');
  return answerOf(phones.map((p) => takenOf(p.replace('+', ''))));
}
