import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: made-up credentials of the web service. */
export const KEYS = { username: 'velo-web', password: 'velo-secret-7f3a91' };

/** The JSON body of a request of the fake; empty for one without a body. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  const text = request?.text ?? '';
  return (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>;
}

/** An answer of Asanak: its status code, its message, its data and the HTTP status. */
export function answerOf(
  code: number | string,
  status: number,
  message = 'fake',
  data: unknown = [],
): TestHttpReply {
  return { status, body: { meta: { status: code, message }, data } };
}

/** The answer of a call that succeeded. */
export function dataOf(data: unknown): TestHttpReply {
  return answerOf(200, 200, 'success', data);
}

/** How Asanak answers a request it took: the id of a number is made of its last digits. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return request.path.endsWith('/getcredit')
    ? dataOf({ credit: 928 })
    : dataOf([1_230_000 + Number(String(bodyOf(request)['destination']).slice(-4))]);
}
