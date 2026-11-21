import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The user of the tests: a made-up user name and password. */
export const KEYS = {
  username: '3120000000',
  password: 'velo-secret',
};

/** The token the fake gives. */
export const TOKEN = 'velo-token';

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** How the authorization API answers a login: a token for a day. */
export function tokenOf(token = TOKEN): TestHttpReply {
  return {
    status: 200,
    body: {
      access_token: token,
      token_type: 'Bearer',
      expires_in: 86400,
      refresh_token: '00000000-0000-4000-8000-000000000000',
      scope: 'sms:send',
      user_id: 100001,
      sub_user_id: 0,
    },
  };
}

/** How Netgsm answers a new job: its id, `QUEUED`, the refused records. */
export function sentOf(
  count: number,
  rejectedItems: readonly { index: number; recipient: string; reason: string }[] = [],
): TestHttpReply {
  return {
    status: 202,
    body: {
      jobId: `1793099129746${String(count).padStart(11, '0')}`,
      status: 'QUEUED',
      accepted: 1,
      rejected: rejectedItems.length,
      rejectedItems,
      rejectedItemsTruncated: false,
      referenceId: null,
    },
  };
}

/** The fake's answer to a request: a token for a login, a job for a send. */
export function answerOf(request: TestHttpRequest, count: number): TestHttpReply {
  return request.path.startsWith('/auth/') ? tokenOf() : sentOf(count);
}

/** Netgsm's error answer: `{ code, message, requestId, timestamp, violations }`. */
export function errorOf(
  status: number,
  code: string,
  message = `${code} (fake)`,
  rejectedItems?: readonly { index: number; recipient: string; reason: string }[],
): TestHttpReply {
  return {
    status,
    body: {
      code,
      message,
      requestId: '0'.repeat(32),
      timestamp: '2026-11-21T10:00:00.000+03:00',
      violations: null,
      ...(rejectedItems === undefined ? {} : { rejectedItems, rejectedItemsTruncated: false }),
    },
  };
}

/** The authorization API's error answer, a problem document with its `code`. */
export function loginErrorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    headers: { 'content-type': 'application/problem+json' },
    body: JSON.stringify({
      type: `urn:problem-type:identity:${code}`,
      title: 'fake',
      status,
      detail: 'fake',
      instance: '/auth/v3/token',
      code,
      request_id: '00000000-0000-4000-8000-000000000000',
    }),
  };
}
