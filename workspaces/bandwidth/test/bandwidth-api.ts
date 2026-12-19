import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: made-up client credentials, account and application. */
export const KEYS = {
  clientId: 'velo-client',
  clientSecret: 'velo-secret',
  accountId: '9900000',
  applicationId: '93de2206-9669-4e07-948d-329f4b722ee2',
};

/** The path of the token endpoint of the fake. */
export const TOKEN_PATH = '/api/v1/oauth2/token';

/** The path of the send endpoint of the fake. */
export const SEND_PATH = `/api/v2/users/${KEYS.accountId}/messages`;

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/** How the token endpoint answers the client credentials grant. */
export function tokenOf(token: string): TestHttpReply {
  return {
    status: 200,
    body: { access_token: token, token_type: 'Bearer', expires_in: 3600 },
  };
}

/** How the Messaging API answers a new message: 202 with the message, its id and segments. */
export function sentOf(count: number, segmentCount = 1): TestHttpReply {
  return {
    status: 202,
    body: {
      id: `1589228074636lm4k2je${String(count).padStart(8, '0')}`,
      owner: '+12025550100',
      applicationId: KEYS.applicationId,
      time: '2026-12-18T10:00:00.000Z',
      segmentCount,
      direction: 'out',
      to: ['+447700900123'],
      from: '+12025550100',
      text: 'Hi',
    },
  };
}

/** Bandwidth's error answer: `{ type, description, fieldErrors }`. */
export function errorOf(
  status: number,
  type: string,
  fieldErrors?: readonly { fieldName: string; description: string }[],
): TestHttpReply {
  return {
    status,
    body: {
      type,
      description: `${type} (fake)`,
      ...(fieldErrors === undefined ? {} : { fieldErrors }),
    },
  };
}
