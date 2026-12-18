import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up access token. */
export const KEYS = {
  accessToken: 'velo-access-token',
};

/** A made-up websms user, for Basic. */
export const USER = {
  username: 'velo-user',
  password: 'velo-password',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/**
 * How websms answers a request it took: `200`, `statusCode` 2000 (or 2001 when queued), the
 * `transferId` and the SMS it made.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  smsCount = 1,
  statusCode = 2000,
): TestHttpReply {
  const body = bodyOf(request);
  return {
    status: 200,
    body: {
      statusCode,
      statusMessage: statusCode === 2000 ? 'OK' : 'OK_QUEUED',
      transferId: `00${String(count).padStart(18, '0')}`,
      ...(typeof body['clientMessageId'] === 'string'
        ? { clientMessageId: body['clientMessageId'] }
        : {}),
      smsCount,
    },
  };
}

/** websms's error answer: `200` (or `status`) with the `statusCode` and its message. */
export function errorOf(statusCode: number, status = 200): TestHttpReply {
  return { status, body: { statusCode, statusMessage: `Error ${String(statusCode)} (fake)` } };
}
