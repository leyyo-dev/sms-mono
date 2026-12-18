import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API token. */
export const TOKEN = { apiToken: 'apit-velo-token' };

/** The account of the tests with the older authentication: a made-up API key and secret. */
export const KEYS = { apiKey: 'velo1234', apiSecret: 'velo-secret' };

/** The form of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/**
 * How Mocean answers a send (202): an entry per recipient of `mocean-to`, `status` 0, its
 * `receiver` and `msgid`; the numbers in `refused` get `status` 5 instead.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  refused: readonly string[] = [],
): TestHttpReply {
  const receivers = (formOf(request)['mocean-to'] ?? '').split(',').filter((n) => n !== '');
  return {
    status: 202,
    body: {
      messages: receivers.map((receiver, i) =>
        refused.includes(receiver)
          ? { status: 5, receiver, err_msg: 'Destination is blacklisted (fake)' }
          : { status: 0, receiver, msgid: `cust${String(count).padStart(6, '0')}-${String(i)}` },
      ),
    },
  };
}

/** Mocean's answer of a refused request: one entry without a receiver, a non-zero `status`. */
export function errorOf(status: number, httpStatus = 202): TestHttpReply {
  return {
    status: httpStatus,
    body: { messages: [{ status, err_msg: `Error ${String(status)} (fake)` }] },
  };
}

/** How Mocean answers the balance: `status` 0 and the value. */
export function balanceOf(): TestHttpReply {
  return { status: 200, body: { status: 0, value: 100 } };
}
