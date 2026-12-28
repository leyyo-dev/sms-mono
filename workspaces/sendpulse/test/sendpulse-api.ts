import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: made-up client credentials. */
export const KEYS = { clientId: 'velo-client-id', clientSecret: 'velo-client-secret-4A7F' };

/** The path of the token endpoint. */
export const TOKEN_PATH = '/oauth/access_token';

/** The path of a send. */
export const SEND_PATH = '/sms/send';

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** The number of a send: each has one. */
export function phoneOf(request: TestHttpRequest | undefined): string {
  const phones = bodyOf(request)['phones'];
  return Array.isArray(phones) && phones.length === 1 ? String(phones[0]) : '';
}

/** How the token endpoint answers the client credentials. */
export function tokenOf(token = 'velo-token'): TestHttpReply {
  return { status: 200, body: { access_token: token, token_type: 'Bearer', expires_in: 3600 } };
}

/** How SendPulse answers a campaign it made: its id, and what it did with the numbers. */
export function sentOf(count: number, sends = 1, exceptions = 0): TestHttpReply {
  return {
    status: 200,
    body: { result: true, campaign_id: 503422 + count, counters: { exceptions, sends } },
  };
}

/** An error of SendPulse: `{ error_code, message }`, with a `400` unless `status` is given. */
export function errorOf(code: number, status = 400): TestHttpReply {
  return { status, body: { error_code: code, message: 'fake' } };
}

/** The answer of `GET /user/balance/detail`. */
export function balanceOf(): TestHttpReply {
  return {
    status: 200,
    body: { balance: { main: '9.36', bonus: '5.00', currency: 'USD' }, email: {}, smtp: {} },
  };
}
