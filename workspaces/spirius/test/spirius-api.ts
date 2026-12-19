import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API user. */
export const KEYS = {
  username: 'velo-user',
  password: 'velo-password',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** A made-up transaction id of the fake, in the UUID form Spirius uses. */
export function transactionIdOf(count: number, index = 0): string {
  return `28fc2e4a-abc2-4942-9eec-${String(count * 100 + index).padStart(12, '0')}`;
}

/**
 * How Spirius answers a message it took: `202`, `Accepted for delivery`, the SMS of the message
 * and a `transactionId`, a list when `to` is a list.
 */
export function sentOf(request: TestHttpRequest, count: number, numberOfSms = 1): TestHttpReply {
  const to = bodyOf(request)['to'];
  return {
    status: 202,
    body: {
      detail: 'Accepted for delivery',
      numberOfSms,
      transactionId: Array.isArray(to)
        ? to.map((_, index) => transactionIdOf(count, index))
        : transactionIdOf(count),
      remainingRequestQuota: 25,
    },
  };
}

/** Spirius's error answer: the status and its `detail`. */
export function errorOf(status: number, detail = `Error ${String(status)} (fake)`): TestHttpReply {
  return { status, body: { detail } };
}
