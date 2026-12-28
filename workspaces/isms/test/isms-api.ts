import { createServer } from 'node:net';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up username and password. */
export const KEYS = { username: 'veloapi', password: 'velo-pass-4A7F' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** One entry of `results`: a taken one gets the id `id-<number>`. */
export function entryOf(dstno: string, code: number | string = 2000): Record<string, unknown> {
  const isTaken = String(code) === '2000';
  return {
    dstno,
    code,
    status: isTaken ? 'success' : 'error',
    ...(isTaken ? { sms_id: `id-${dstno}` } : {}),
  };
}

/** An answer with `results`. */
export function sentOf(...results: readonly unknown[]): TestHttpReply {
  return { status: 200, body: { status: 'success', code: 2000, message: 'SUCCESS', results } };
}

/** How iSMS answers a request when nothing is wrong. */
export function answerOf(request: TestHttpRequest): TestHttpReply {
  switch (request.path) {
    case '/isms_send_json.php': {
      const messages = bodyOf(request)['messages'] as readonly { readonly dstno: string }[];
      return sentOf(...messages.map((m) => entryOf(m.dstno)));
    }
    case '/isms_balance_json.php':
      return { status: 200, body: { status: 'success', code: 0, balance: '150.00' } };
    default:
      return { status: 404 };
  }
}

/** An error answer of the whole request, in a `200` unless a status is given. */
export function errorOf(code: number | string, message = 'fake', status = 200): TestHttpReply {
  return { status, body: { status: 'error', code, message } };
}

/** The address of a port nothing listens on: one the system gave, closed again. */
export async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
}
