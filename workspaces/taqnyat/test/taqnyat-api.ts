import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up bearer token. */
export const KEYS = { token: 'velo-bearer-token' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** Taqnyat's answer of a send that took `accepted` and refused `rejected`. */
export function answerOf(
  accepted: readonly string[],
  rejected: readonly string[] = [],
  messageId: number | undefined = 5452899970,
): TestHttpReply {
  const listOf = (numbers: readonly string[]): string =>
    `[${numbers.map((n) => `${n},`).join('')}]`;
  return {
    status: 201,
    body: {
      statusCode: 201,
      messageId,
      cost: 0.026,
      currency: 'SAR',
      totalCount: accepted.length,
      msgLength: 1,
      accepted: listOf(accepted),
      rejected: listOf(rejected),
    },
  };
}

/** How Taqnyat answers a message it takes for every recipient. */
export function sentOf(request: TestHttpRequest, count: number): TestHttpReply {
  const recipients = bodyOf(request)['recipients'];
  return answerOf(Array.isArray(recipients) ? recipients.map(String) : [], [], 5452899970 + count);
}

/** An error answer with the text of the error table and, as for the templates, its code. */
export function errorOf(message: string, errorCode?: number, status = 400): TestHttpReply {
  return {
    status,
    body: { statusCode: 400, message, ...(errorCode === undefined ? {} : { errorCode }) },
  };
}

/** The answer to a wrong bearer token. */
export function unauthorizedOf(status = 401): TestHttpReply {
  return { status, body: { statusCode: 401, message: 'invalid credentials information' } };
}

/** The answer of `GET /account/balance`. */
export function balanceOf(): TestHttpReply {
  return {
    status: 200,
    body: {
      statusCode: 200,
      accountStatus: 'active',
      accountExpiryDate: '23-08-2030',
      balance: '2044.000',
      currency: 'SAR',
    },
  };
}
