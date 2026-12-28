import { createServer } from 'node:net';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API username and password. */
export const KEYS = { username: 'veloapi', password: 'velo-pass-4A7F' };

/** The id of the messages the fake takes. */
export const MSG_ID = 'f4c841adee210f31307633ceaebff2ec';

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** The numbers of `mobile` of a request. */
function numbersOf(request: TestHttpRequest): readonly string[] {
  const mobile = bodyOf(request)['mobile'];
  return typeof mobile === 'string' ? mobile.split(',') : [];
}

/** An answer of a send that took `numbers` numbers. */
export function sentOf(numbers: number | undefined, id: unknown = MSG_ID): TestHttpReply {
  return {
    status: 200,
    body: {
      result: 'OK',
      'msg-id': id,
      numbers,
      'points-charged': numbers,
      'balance-after': 178,
      'unix-timestamp': 1684763355,
    },
  };
}

/** An answer of `validate/`. */
export function validOf(lists: {
  readonly OK?: readonly unknown[];
  readonly ER?: readonly unknown[];
  readonly NR?: readonly unknown[];
}): TestHttpReply {
  return { status: 200, body: { result: 'OK', mobile: { ER: [], NR: [], OK: [], ...lists } } };
}

/** How kwtSMS answers a request when nothing is wrong. */
export function answerOf(request: TestHttpRequest): TestHttpReply {
  switch (request.path) {
    case '/API/send/':
      return sentOf(numbersOf(request).length);
    case '/API/validate/':
      return validOf({ OK: numbersOf(request) });
    case '/API/balance/':
      return { status: 200, body: { result: 'OK', available: 150, purchased: 1000 } };
    default:
      return { status: 404 };
  }
}

/** An error answer: `{ result: 'ERROR', code, description }`. */
export function errorOf(code: string, status = 406): TestHttpReply {
  return { status, body: { result: 'ERROR', code, description: 'fake' } };
}

/** The address of a port nothing listens on: one the system gave, closed again. */
export async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
}
