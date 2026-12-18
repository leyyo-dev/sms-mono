import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API token. */
export const KEYS = {
  token: 'velo-token',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/**
 * How SMSFactor answers a send to one number: `status` 1, the campaign's ticket and the counters
 * of the numbers (`sent` 1); `extra` overrides them (`{ sent: 0, invalid: 1 }`).
 */
export function sentOf(count: number, extra: Record<string, unknown> = {}): TestHttpReply {
  return {
    status: 200,
    body: {
      status: 1,
      message: 'OK',
      ticket: String(14672468 + count),
      cost: 1,
      credits: 642,
      total: 1,
      sent: 1,
      blacklisted: 0,
      duplicated: 0,
      npai: 0,
      invalid: 0,
      not_allowed: 0,
      flood: 0,
      country_limit: 0,
      ...extra,
    },
  };
}

/** SMSFactor's error answer: a negative `status` and its message, with the HTTP status. */
export function errorOf(code: number, status = 200): TestHttpReply {
  return { status, body: { status: code, message: `Error ${String(code)} (fake)` } };
}

/** The answer of `GET /credits`. */
export function creditsOf(): TestHttpReply {
  return {
    status: 200,
    body: {
      status: 1,
      message: 'OK',
      credits: '44690',
      postpaid: '0',
      postpaid_limit: false,
      unlimited: false,
    },
  };
}
