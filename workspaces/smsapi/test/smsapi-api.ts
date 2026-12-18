import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up OAuth token. */
export const KEYS = {
  token: 'velo-oauth-token',
};

/** The form of a request of the fake, as an object (each field once). */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** What the fake's answer to a send holds besides its messages. */
export interface FakeSent {
  /** `errors[i]` gives the i-th message an `error`. */
  readonly errors?: readonly (number | null)[];
  /** The numbers left out of the answer. */
  readonly left?: readonly string[];
  /** The parts of every message; 1 when missing. */
  readonly parts?: number;
}

/**
 * How SMSAPI answers a send with `format=json`: `count` and a message per recipient of the
 * request's `to`, with its id, `parts` and `QUEUE`, shaped by `sent`.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  { errors = [], left = [], parts = 1 }: FakeSent = {},
): TestHttpReply {
  const numbers = (formOf(request)['to'] ?? '')
    .split(',')
    .filter((n) => n !== '' && !left.includes(n));
  return {
    status: 200,
    body: {
      count: numbers.length,
      list: numbers.map((number, i) => ({
        id: `6${String(count).padStart(3, '0')}${String(i)}F1B14346335B944450980`,
        points: 0.16,
        number,
        date_sent: 1766052000,
        submitted_number: number,
        status: 'QUEUE',
        error: errors[i] ?? null,
        idx: null,
        parts,
      })),
    },
  };
}

/** SMSAPI's error answer of `sms.do`: `{ error, message }`, with a `200` unless `status` is given. */
export function errorOf(error: number | string, status = 200): TestHttpReply {
  return {
    status,
    body: { error, message: `Error ${String(error)} (fake)`, invalid_numbers: [] },
  };
}

/** SMSAPI's answer to a refused token: `401`, `authorization_failed`. */
export function unauthorized(): TestHttpReply {
  return {
    status: 401,
    body: {
      message: 'Authorization failed',
      error: 'authorization_failed',
      developer_description: null,
      errors: null,
    },
  };
}

/** The answer of `GET /profile`. */
export function profileOf(): TestHttpReply {
  return {
    status: 200,
    body: {
      name: 'Velo',
      email: 'ops@velo.example',
      username: 'velo',
      payment_type: 'prepaid',
      user_type: 'native',
      points: 100.5,
    },
  };
}
