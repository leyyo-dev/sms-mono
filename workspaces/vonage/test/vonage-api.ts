import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and secret. */
export const KEYS = {
  apiKey: 'velo1234',
  apiSecret: 'velo-secret',
};

/** The form of a request of the fake. */
export function formOf(request: TestHttpRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request.text));
}

/** How the SMS API answers a sent message: 200, `message-count` and one entry per part. */
export function sentOf(count: number, parts = 1): TestHttpReply {
  return {
    status: 200,
    body: {
      'message-count': String(parts),
      messages: Array.from({ length: parts }, (_, i) => ({
        to: '447700900123',
        'message-id': `${String(count).padStart(8, '0')}-${String(i)}`,
        status: '0',
        'remaining-balance': '3.14159265',
        'message-price': '0.03330000',
        network: '12345',
      })),
    },
  };
}

/** The SMS API's answer for a refused message: 200 and a non-zero `status` with its text. */
export function errorOf(status: string): TestHttpReply {
  return {
    status: 200,
    body: {
      'message-count': '1',
      messages: [{ status, 'error-text': `Error ${status} (fake)` }],
    },
  };
}
