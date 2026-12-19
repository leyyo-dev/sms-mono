import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up api_id. */
export const KEYS = {
  apiId: 'VELO-0000-1111-2222-3333',
};

/** The form of a request of the fake, as an object (each field once). */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** What the fake's answer to a send holds besides its accepted recipients. */
export interface FakeSent {
  /** `errors[i]` gives the i-th recipient an `ERROR` with that code. */
  readonly errors?: readonly (number | null)[];
  /** The numbers left out of the answer. */
  readonly left?: readonly string[];
}

/**
 * How SMS.ru answers a send with `json=1`: `OK`, a result per number of the request's `to`
 * (an `sms_id`, or an `ERROR` with its code), and the balance, shaped by `sent`.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  { errors = [], left = [] }: FakeSent = {},
): TestHttpReply {
  const numbers = (formOf(request)['to'] ?? '')
    .split(',')
    .filter((n) => n !== '' && !left.includes(n));
  return {
    status: 200,
    body: {
      status: 'OK',
      status_code: 100,
      sms: Object.fromEntries(
        numbers.map((number, i) => {
          const error = errors[i] ?? null;
          return [
            number,
            error === null
              ? {
                  status: 'OK',
                  status_code: 100,
                  sms_id: `${String(count).padStart(6, '0')}-${String(10000000 + i)}`,
                }
              : {
                  status: 'ERROR',
                  status_code: error,
                  status_text: `Error ${String(error)} (fake)`,
                },
          ];
        }),
      ),
      balance: 4122.56,
    },
  };
}

/** SMS.ru's answer to a request it refused as a whole: `ERROR` and its code, with a `200`. */
export function errorOf(code: number, status = 200): TestHttpReply {
  return {
    status,
    body: { status: 'ERROR', status_code: code, status_text: `Error ${String(code)} (fake)` },
  };
}

/** The answer of `POST /auth/check` to a valid api_id. */
export function checkedOf(): TestHttpReply {
  return { status: 200, body: { status: 'OK', status_code: 100 } };
}
