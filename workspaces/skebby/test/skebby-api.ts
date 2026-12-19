import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up user key and access token. */
export const KEYS = {
  userKey: 'UK0000001',
  accessToken: 'AT00000000000000000000001',
};

/** The login of the tests: a made-up e-mail and API password. */
export const LOGIN = {
  username: 'shop@example.com',
  password: 'not-a-real-password',
};

/** The keys the fake's `GET /token` answers for `LOGIN`. */
export const TAKEN = {
  userKey: 'UK0000002',
  accessToken: 'AT00000000000000000000002',
};

/** The `Authorization` header of `LOGIN`. */
export const BASIC = `Basic ${Buffer.from(`${LOGIN.username}:${LOGIN.password}`).toString('base64')}`;

/** The order id the fake answers. */
export const ORDER_ID = 'ord-0001';

/** How Skebby answers `GET /token`: `USER_KEY;ACCESS_TOKEN` as plain text. */
export function tokenOf(keys: { userKey: string; accessToken: string } = TAKEN): TestHttpReply {
  return {
    status: 200,
    headers: { 'content-type': 'text/plain' },
    body: `${keys.userKey};${keys.accessToken}`,
  };
}

/** How Skebby answers a send it accepted: `201`, `result` `OK`, the order id and the total. */
function sentOf(request: TestHttpRequest, orderId = ORDER_ID): TestHttpReply {
  const body = request.body as { recipient?: string[] } | undefined;
  return {
    status: 201,
    body: { result: 'OK', order_id: orderId, total_sent: body?.recipient?.length ?? 0 },
  };
}

/** The fake's answer to a request: `GET /token`, `GET /status`, else a send. */
export function answerOf(request: TestHttpRequest): TestHttpReply {
  if (request.path.endsWith('/token')) {
    return tokenOf();
  }
  if (request.path.endsWith('/status')) {
    return { status: 200, body: { money: null, sms: [{ type: 'GP', quantity: 10 }] } };
  }
  return sentOf(request);
}

/** Skebby's answer to a call it refused: the status and a free text, as its docs say. */
export function errorOf(status: number, details = 'Error (fake)'): TestHttpReply {
  return { status, headers: { 'content-type': 'text/plain' }, body: details };
}
