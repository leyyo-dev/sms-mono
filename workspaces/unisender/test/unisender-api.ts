import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = { apiKey: 'velo-api-key' };

/** The form fields of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** A recipient Unisender took, with the id of its SMS. */
export function takenOf(phone: string, id = 142_460_906): object {
  return { sms_id: id, phone, price: 0, currency: 'USD' };
}

/** An answer with a `result`, as it is given. */
export function resultOf(result: unknown): TestHttpReply {
  return { status: 200, body: { result } };
}

/** Unisender's error answer, with a `200` unless `status` is given. */
export function errorOf(code: string, status = 200): TestHttpReply {
  return { status, body: { error: `AK100310-02 [${code}] (fake)`, code, result: '' } };
}

/** How Unisender answers a send: an object for one number, a list for several. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  const entries = (formOf(request)['phone'] ?? '')
    .split(',')
    .map((phone, i) => takenOf(phone, 142_460_906 + i));
  return resultOf(entries.length === 1 ? entries[0] : entries);
}
