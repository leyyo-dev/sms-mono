import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up username and API key. */
export const KEYS = {
  username: 'velo-rentals',
  apiKey: 'velo-cpsms-api-key',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** CPSMS.dk's answer when it sent to every recipient of the request, `smsAmount` parts each. */
export function sentOf(request: TestHttpRequest, smsAmount = 1): TestHttpReply {
  const to = bodyOf(request)['to'];
  return {
    status: 200,
    body: {
      success: (Array.isArray(to) ? to : []).map((number: unknown) => ({
        to: number,
        cost: smsAmount,
        smsAmount,
      })),
    },
  };
}

/** CPSMS.dk's error of a whole request: one object, with the code as its status by default. */
export function errorOf(code: number, status = code): TestHttpReply {
  return { status, body: { error: { code, message: `Error ${String(code)} (fake)` } } };
}

/** The answer of `GET /v2/creditvalue`. */
export function creditOf(): TestHttpReply {
  return { status: 200, body: { credit: '9.843,40' } };
}
